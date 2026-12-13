export async function onRequestGet({ env }) {
  if (!env.DB) return json({ error: "database_not_configured" }, 503);
  try {
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS game_scores (telegram_id TEXT PRIMARY KEY, name TEXT NOT NULL, coins INTEGER NOT NULL DEFAULT 0, earned INTEGER NOT NULL DEFAULT 0, bakery_xp INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)").run();
    const result = await env.DB.prepare("SELECT name, coins, bakery_xp FROM game_scores ORDER BY coins DESC, bakery_xp DESC, updated_at ASC LIMIT 50").all();
    return json({ players: result.results || [] });
  } catch (error) {
    console.error("Leaderboard unavailable", error);
    return json({ error: "leaderboard_unavailable" }, 503);
  }
}
import { authorizedUser, json } from "../_lib.js";
export async function onRequestPost({ request, env }) {
  if (!env.BOT_TOKEN) return json({ error: "bot_not_configured" }, 503);
  if (!env.DB) return json({ error: "database_not_configured" }, 503);
  const auth = await authorizedUser(request, env);
  if (auth.error) return auth.error;
  const user = auth.verified.user;
  const id = auth.userId;
  const name = user.username ? "@" + user.username : (String(user.first_name || "Пекарь").slice(0, 40));
  const safeInt = value => Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Math.min(Number(value), 9000000000000) : 0;
  const coins = safeInt(auth.body.coins), earned = safeInt(auth.body.earned), bakeryXp = safeInt(auth.body.bakeryXp);
  try {
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS game_scores (telegram_id TEXT PRIMARY KEY, name TEXT NOT NULL, coins INTEGER NOT NULL DEFAULT 0, earned INTEGER NOT NULL DEFAULT 0, bakery_xp INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)").run();
    await env.DB.prepare("INSERT INTO game_scores (telegram_id, name, coins, earned, bakery_xp, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(telegram_id) DO UPDATE SET name = excluded.name, coins = excluded.coins, earned = excluded.earned, bakery_xp = excluded.bakery_xp, updated_at = excluded.updated_at").bind(id, name, coins, earned, bakeryXp, Date.now()).run();
    const result = await env.DB.prepare("SELECT name, coins, bakery_xp FROM game_scores ORDER BY coins DESC, bakery_xp DESC, updated_at ASC LIMIT 50").all();
    const rank = await env.DB.prepare("SELECT COUNT(*) + 1 AS position FROM game_scores WHERE coins > ? OR (coins = ? AND telegram_id < ?)").bind(coins, coins, id).first();
    return json({ players: result.results || [], rank: rank?.position || 1 });
  } catch (error) {
    console.error("Leaderboard unavailable", error);
    return json({ error: "leaderboard_unavailable" }, 503);
  }
}


