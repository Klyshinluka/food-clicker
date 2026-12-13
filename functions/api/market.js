import { authorizedUser, json } from "../_lib.js";
const EDITIONS = [
  { serial: 1, key: "bronze", name: "Классическая бронза", rarity: "Обычный" },
  { serial: 2, key: "bronze", name: "Классическая бронза", rarity: "Обычный" },
  { serial: 3, key: "bronze", name: "Классическая бронза", rarity: "Обычный" },
  { serial: 4, key: "bronze", name: "Классическая бронза", rarity: "Обычный" },
  { serial: 5, key: "silver", name: "Серебряная посыпка", rarity: "Редкий" },
  { serial: 6, key: "silver", name: "Серебряная посыпка", rarity: "Редкий" },
  { serial: 7, key: "silver", name: "Серебряная посыпка", rarity: "Редкий" },
  { serial: 8, key: "gold", name: "Золотая глазурь", rarity: "Эпический" },
  { serial: 9, key: "gold", name: "Золотая глазурь", rarity: "Эпический" },
  { serial: 10, key: "diamond", name: "Алмазная посыпка", rarity: "Легендарный" }
];
const COST = 100000;
async function ensureTables(db) {
  await db.prepare("CREATE TABLE IF NOT EXISTS game_scores (telegram_id TEXT PRIMARY KEY, name TEXT NOT NULL, coins INTEGER NOT NULL DEFAULT 0, earned INTEGER NOT NULL DEFAULT 0, bakery_xp INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS donut_items (serial INTEGER PRIMARY KEY, model_key TEXT NOT NULL, model_name TEXT NOT NULL, rarity TEXT NOT NULL, owner_id TEXT, listed INTEGER NOT NULL DEFAULT 0, price INTEGER NOT NULL DEFAULT 0, created_at INTEGER)").run();
  for (const item of EDITIONS) await db.prepare("INSERT OR IGNORE INTO donut_items (serial, model_key, model_name, rarity) VALUES (?, ?, ?, ?)").bind(item.serial, item.key, item.name, item.rarity).run();
}
function displayName(user) { return user.username ? "@" + String(user.username).slice(0, 32) : String(user.first_name || "Игрок").slice(0, 40); }
async function state(db, id) {
  const [balance, mine, listings, supply] = await Promise.all([
    db.prepare("SELECT coins FROM game_scores WHERE telegram_id = ?").bind(id).first(),
    db.prepare("SELECT serial, model_key, model_name, rarity, listed, price FROM donut_items WHERE owner_id = ? ORDER BY serial").bind(id).all(),
    db.prepare("SELECT d.serial, d.model_key, d.model_name, d.rarity, d.price, s.name AS seller_name FROM donut_items d JOIN game_scores s ON s.telegram_id = d.owner_id WHERE d.listed = 1 AND d.owner_id != ? ORDER BY d.price ASC, d.serial ASC LIMIT 50").bind(id).all(),
    db.prepare("SELECT COUNT(*) AS remaining FROM donut_items WHERE owner_id IS NULL").first()
  ]);
  return { balance: Number(balance?.coins || 0), mine: mine.results || [], listings: listings.results || [], remaining: Number(supply?.remaining || 0) };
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
      const slot = await db.prepare("SELECT serial, model_key, model_name, rarity FROM donut_items WHERE owner_id IS NULL ORDER BY RANDOM() LIMIT 1").first();
      if (!slot) return json({ error: "edition_sold_out" }, 409);
      const reserved = await db.prepare("UPDATE donut_items SET owner_id = ?, created_at = ? WHERE serial = ? AND owner_id IS NULL").bind(id, Date.now(), slot.serial).run();
      if (!reserved.meta?.changes) return json({ error: "edition_sold_out" }, 409);
      const charged = await db.prepare("UPDATE game_scores SET coins = coins - ?, updated_at = ? WHERE telegram_id = ? AND coins >= ?").bind(COST, Date.now(), id, COST).run();
      if (!charged.meta?.changes) {
        await db.prepare("UPDATE donut_items SET owner_id = NULL, created_at = NULL WHERE serial = ? AND owner_id = ?").bind(slot.serial, id).run();
        return json({ error: "not_enough_coins" }, 409);
      }
      return json({ ...(await state(db, id)), item: slot, model_name: slot.model_name, serial: slot.serial });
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
      const result = await state(db, id);
      return json({ ...result, seller_fee: Number(item.price) - sellerNet });
    }
    return json({ error: "unknown_action" }, 400);
  } catch (error) {
    console.error("Market unavailable", error);
    return json({ error: "market_unavailable" }, 503);
  }
}
