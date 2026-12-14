import { authorizedUser, json } from "../_lib.js";
const FOOD_TYPES = [{ key: "donut", name: "Пончик", models: ["Классический", "Клубничный", "Шоколадный", "Ванильный", "Карамельный"] }];
const RARITIES = [
  { key: "bronze", name: "Бронзовый", rarity: "Обычный", chance: 50, botPrice: 3000 },
  { key: "silver", name: "Серебряный", rarity: "Редкий", chance: 30, botPrice: 7500 },
  { key: "gold", name: "Золотой", rarity: "Эпический", chance: 15, botPrice: 20000 },
  { key: "diamond", name: "Алмазный", rarity: "Легендарный", chance: 5, botPrice: 100000 }
];
const TOTAL = 100, COST = 10000;
function makeEdition(serial) {
  const cycle = (serial - 1) % 20;
  const rarity = RARITIES[cycle < 10 ? 0 : cycle < 16 ? 1 : cycle < 19 ? 2 : 3];
  const food = FOOD_TYPES[0];
  const model = food.models[(serial - 1) % food.models.length];
  return { serial, food_type: food.key, model_key: rarity.key, model_name: model + " · " + rarity.name, rarity: rarity.rarity };
}
function botPrice(key) { return RARITIES.find((r) => r.key === key)?.botPrice || 1000; }
function displayName(user) { return user.username ? "@" + String(user.username).slice(0, 32) : String(user.first_name || "Игрок").slice(0, 40); }
async function ensureTables(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS game_scores (telegram_id TEXT PRIMARY KEY, name TEXT NOT NULL, coins INTEGER NOT NULL DEFAULT 0, earned INTEGER NOT NULL DEFAULT 0, bakery_xp INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS donut_items (serial INTEGER PRIMARY KEY, model_key TEXT NOT NULL, model_name TEXT NOT NULL, rarity TEXT NOT NULL, food_type TEXT NOT NULL DEFAULT 'donut', owner_id TEXT, listed INTEGER NOT NULL DEFAULT 0, price INTEGER NOT NULL DEFAULT 0, created_at INTEGER)").run();
  const columns = await db.prepare("PRAGMA table_info(donut_items)").all();
  if (!(columns.results || []).some((column) => column.name === "food_type")) await db.prepare("ALTER TABLE donut_items ADD COLUMN food_type TEXT NOT NULL DEFAULT 'donut'").run();
  const existing = await db.prepare("SELECT MAX(serial) AS last_serial FROM donut_items").first();
  for (let serial = Number(existing?.last_serial || 0) + 1; serial <= TOTAL; serial++) {
    const item = makeEdition(serial);
    await db.prepare("INSERT OR IGNORE INTO donut_items (serial, model_key, model_name, rarity, food_type) VALUES (?, ?, ?, ?, 'donut')").bind(item.serial, item.model_key, item.model_name, item.rarity).run();
  }
  const mixed = await db.prepare("SELECT COUNT(*) AS count FROM donut_items WHERE owner_id IS NULL AND food_type != 'donut'").first();
  if (Number(mixed?.count || 0)) {
    for (let serial = 1; serial <= TOTAL; serial++) {
      const item = makeEdition(serial);
      await db.prepare("UPDATE donut_items SET food_type = 'donut', model_key = ?, model_name = ?, rarity = ? WHERE serial = ? AND owner_id IS NULL").bind(item.model_key, item.model_name, item.rarity, serial).run();
    }
  }
}
async function state(db, id) {
  const [balance, mine, listings, supply, total] = await Promise.all([
    db.prepare("SELECT coins FROM game_scores WHERE telegram_id = ?").bind(id).first(),
    db.prepare("SELECT serial, food_type, model_key, model_name, rarity, listed, price FROM donut_items WHERE owner_id = ? ORDER BY serial").bind(id).all(),
    db.prepare("SELECT d.serial, d.food_type, d.model_key, d.model_name, d.rarity, d.price, s.name AS seller_name FROM donut_items d JOIN game_scores s ON s.telegram_id = d.owner_id WHERE d.listed = 1 AND d.owner_id != ? ORDER BY d.price ASC, d.serial ASC LIMIT 50").bind(id).all(),
    db.prepare("SELECT COUNT(*) AS remaining FROM donut_items WHERE owner_id IS NULL").first(),
    db.prepare("SELECT COUNT(*) AS total FROM donut_items").first()
  ]);
  return { balance: Number(balance?.coins || 0), mine: (mine.results || []).map((item) => ({ ...item, bot_price: botPrice(item.model_key) })), listings: listings.results || [], remaining: Number(supply?.remaining || 0), total: Number(total?.total || TOTAL) };
}
export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ error: "database_not_configured" }, 503);
  if (!env.BOT_TOKEN) return json({ error: "bot_not_configured" }, 503);
  const auth = await authorizedUser(request, env);
  if (auth.error) return auth.error;
  const db = env.DB, id = auth.userId, action = String(auth.body.action || "state");
  try {
    await ensureTables(db);
    const user = auth.verified.user;
    await db.prepare("INSERT OR IGNORE INTO game_scores (telegram_id, name, coins, earned, bakery_xp, updated_at) VALUES (?, ?, 0, 0, 0, ?)").bind(id, displayName(user), Date.now()).run();
    if (action === "state") return json(await state(db, id));
    if (action === "mint") {
      const slot = await db.prepare("SELECT serial, food_type, model_key, model_name, rarity FROM donut_items WHERE owner_id IS NULL ORDER BY RANDOM() LIMIT 1").first();
      if (!slot) return json({ error: "edition_sold_out" }, 409);
      const reserved = await db.prepare("UPDATE donut_items SET owner_id = ?, created_at = ? WHERE serial = ? AND owner_id IS NULL").bind(id, Date.now(), slot.serial).run();
      if (!reserved.meta?.changes) return json({ error: "edition_sold_out" }, 409);
      const charged = await db.prepare("UPDATE game_scores SET coins = coins - ?, updated_at = ? WHERE telegram_id = ? AND coins >= ?").bind(COST, Date.now(), id, COST).run();
      if (!charged.meta?.changes) {
        await db.prepare("UPDATE donut_items SET owner_id = NULL, created_at = NULL WHERE serial = ? AND owner_id = ?").bind(slot.serial, id).run();
        return json({ error: "not_enough_coins" }, 409);
      }
      return json({ ...(await state(db, id)), item: { ...slot, bot_price: botPrice(slot.model_key) }, food_type: "donut", model_name: slot.model_name, serial: slot.serial });
    }
    if (action === "sell") {
      const serial = Number(auth.body.serial);
      if (!Number.isSafeInteger(serial)) return json({ error: "invalid_item" }, 400);
      const item = await db.prepare("SELECT model_key FROM donut_items WHERE serial = ? AND owner_id = ? AND listed = 0").bind(serial, id).first();
      if (!item) return json({ error: "not_owner" }, 409);
      const amount = botPrice(item.model_key);
      const removed = await db.prepare("UPDATE donut_items SET owner_id = NULL, listed = 0, price = 0, created_at = NULL WHERE serial = ? AND owner_id = ? AND listed = 0").bind(serial, id).run();
      if (!removed.meta?.changes) return json({ error: "not_owner" }, 409);
      await db.prepare("UPDATE game_scores SET coins = coins + ?, updated_at = ? WHERE telegram_id = ?").bind(amount, Date.now(), id).run();
      return json({ ...(await state(db, id)), sold_for: amount });
    }
    if (action === "list") {
      const serial = Number(auth.body.serial), price = Number(auth.body.price);
      if (!Number.isSafeInteger(serial) || !Number.isSafeInteger(price) || price < 1 || price > 1000000000000) return json({ error: "invalid_listing" }, 400);
      const result = await db.prepare("UPDATE donut_items SET listed = 1, price = ? WHERE serial = ? AND owner_id = ? AND listed = 0").bind(price, serial, id).run();
      if (!result.meta?.changes) return json({ error: "not_owner" }, 409);
      return json(await state(db, id));
    }
    if (action === "unlist") {
      const serial = Number(auth.body.serial);
      const result = await db.prepare("UPDATE donut_items SET listed = 0, price = 0 WHERE serial = ? AND owner_id = ? AND listed = 1").bind(serial, id).run();
      if (!result.meta?.changes) return json({ error: "not_owner" }, 409);
      return json(await state(db, id));
    }
    if (action === "buy") {
      const serial = Number(auth.body.serial);
      const item = await db.prepare("SELECT owner_id, price FROM donut_items WHERE serial = ? AND listed = 1").bind(serial).first();
      if (!item || String(item.owner_id) === id) return json({ error: "item_unavailable" }, 409);
      const debit = await db.prepare("UPDATE game_scores SET coins = coins - ?, updated_at = ? WHERE telegram_id = ? AND coins >= ?").bind(item.price, Date.now(), id, item.price).run();
      if (!debit.meta?.changes) return json({ error: "not_enough_coins" }, 409);
      const transfer = await db.prepare("UPDATE donut_items SET owner_id = ?, listed = 0, price = 0, created_at = ? WHERE serial = ? AND owner_id = ? AND listed = 1 AND price = ?").bind(id, Date.now(), serial, item.owner_id, item.price).run();
      if (!transfer.meta?.changes) {
        await db.prepare("UPDATE game_scores SET coins = coins + ?, updated_at = ? WHERE telegram_id = ?").bind(item.price, Date.now(), id).run();
        return json({ error: "item_unavailable" }, 409);
      }
      const sellerNet = Math.floor(Number(item.price) * 0.95);
      await db.prepare("UPDATE game_scores SET coins = coins + ?, updated_at = ? WHERE telegram_id = ?").bind(sellerNet, Date.now(), item.owner_id).run();
      return json({ ...(await state(db, id)), seller_fee: Number(item.price) - sellerNet });
    }
    return json({ error: "unknown_action" }, 400);
  } catch (error) {
    console.error("Market unavailable", error);
    return json({ error: "market_unavailable" }, 503);
  }
}
