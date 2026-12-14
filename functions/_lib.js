const encoder = new TextEncoder();
async function hmac(keyBytes, message) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}
const toHex = bytes => Array.from(bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes, b => b.toString(16).padStart(2, "0")).join("");
function same(a, b) { if (a.length !== b.length) return false; let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0; }
export async function telegramUser(initData, token) {
  if (!initData || !token) return null;
  const p = new URLSearchParams(initData), hash = p.get("hash"); if (!hash) return null;
  const check = [...p.entries()].filter(([k]) => k !== "hash").sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => k + "=" + v).join("\n");
  const secret = await hmac(encoder.encode("WebAppData"), token);
  if (!same(hash, toHex(await hmac(secret, check)))) return null;
  const authDate = Number(p.get("auth_date")), now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(authDate) || authDate > now + 60 || now - authDate > 86400) return null;
  try { const user = JSON.parse(p.get("user") || "null"); if (!user || !Number.isSafeInteger(Number(user.id))) return null; return { user, startParam: p.get("start_param") || "" }; } catch { return null; }
}
export function json(data, status = 200) { return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } }); }
const APP_URL = "https://food-clicker.pages.dev";
async function telegramApi(env, method, payload) {
  const response = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/" + method, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload || {}) });
  const result = await response.json(); if (!response.ok || !result.ok) throw new Error("Telegram " + method + " failed (" + response.status + "): " + (result.description || "unknown_error")); return result.result;
}
export async function configureBot(env) {
  const expectedUrl = APP_URL + "/telegram", current = await telegramApi(env, "getWebhookInfo");
  let webhookReady = current.url === expectedUrl; const webhookReplaced = Boolean(current.url && !webhookReady);
  if (!webhookReady) { const secret = toHex(await crypto.subtle.digest("SHA-256", encoder.encode(env.BOT_TOKEN))); await telegramApi(env, "setWebhook", { url: expectedUrl, secret_token: secret, allowed_updates: ["message"] }); webhookReady = true; }
  await telegramApi(env, "setChatMenuButton", { menu_button: { type: "web_app", text: "Играть", web_app: { url: APP_URL + "/" } } });
  return { webhookReady, webhookReplaced, webhookConflict: false };
}
export async function validTelegramWebhook(request, token) {
  if (!token) return false; const received = request.headers.get("x-telegram-bot-api-secret-token") || "";
  const expected = toHex(await crypto.subtle.digest("SHA-256", encoder.encode(token))); return same(received, expected);
}
function newCode() { const b = crypto.getRandomValues(new Uint8Array(9)); return [...b].map(x => x.toString(36).padStart(2, "0")).join("").slice(0, 12); }
async function ensurePlayerProfileColumns(db) {
  for (const column of ["username", "first_name", "last_name"]) {
    try { await db.prepare("ALTER TABLE players ADD COLUMN " + column + " TEXT").run(); } catch (error) {
      if (!/duplicate column|already exists/i.test(String(error.message || error))) throw error;
    }
  }
}
export async function getPlayerAndReferrals(env, userId, startParam, profile = {}) {
  const db = env.DB;
  await db.prepare("INSERT OR IGNORE INTO players (telegram_id) VALUES (?)").bind(userId).run();
  await ensurePlayerProfileColumns(db);
  await db.prepare("UPDATE players SET username = ?, first_name = ?, last_name = ? WHERE telegram_id = ?")
    .bind(profile.username || null, profile.first_name || null, profile.last_name || null, userId).run();
  let row = await db.prepare("SELECT code FROM referral_codes WHERE inviter_id = ?").bind(userId).first();
  if (!row) { await db.prepare("INSERT OR IGNORE INTO referral_codes (code, inviter_id) VALUES (?, ?)").bind(newCode(), userId).run(); row = await db.prepare("SELECT code FROM referral_codes WHERE inviter_id = ?").bind(userId).first(); }
  const m = /^ref_([a-z0-9]{6,20})$/i.exec(String(startParam || ""));
  if (m) {
    const inviter = await db.prepare("SELECT inviter_id FROM referral_codes WHERE code = ?").bind(m[1]).first();
    if (inviter && String(inviter.inviter_id) !== userId) {
      const inviterId = String(inviter.inviter_id), now = Date.now();
      await db.batch([
        db.prepare("INSERT OR IGNORE INTO referrals (invitee_id, inviter_id, created_at) VALUES (?, ?, ?)").bind(userId, inviterId, now),
        db.prepare("INSERT OR IGNORE INTO rewards (id, telegram_id, amount, kind, created_at) SELECT 'invitee:' || ?, ?, 15000, 'invitee', ? WHERE EXISTS (SELECT 1 FROM referrals WHERE invitee_id = ? AND inviter_id = ?)").bind(userId, userId, now, userId, inviterId),
        db.prepare("INSERT OR IGNORE INTO rewards (id, telegram_id, amount, kind, created_at) SELECT 'inviter:' || ?, ?, 30000, 'inviter', ? WHERE EXISTS (SELECT 1 FROM referrals WHERE invitee_id = ? AND inviter_id = ?)").bind(userId, inviterId, now, userId, inviterId)
      ]);
    }
  }
  const pending = await db.prepare("SELECT id, amount, kind FROM rewards WHERE telegram_id = ? AND claimed_at IS NULL ORDER BY created_at").bind(userId).all();
  const invited = await db.prepare("SELECT p.username, p.first_name, p.last_name, r.created_at, CASE WHEN EXISTS (SELECT 1 FROM rewards rw WHERE rw.telegram_id = p.telegram_id AND rw.kind = 'invitee') THEN 1 ELSE 0 END AS bonus_paid FROM referrals r JOIN players p ON p.telegram_id = r.invitee_id WHERE r.inviter_id = ? ORDER BY r.created_at DESC LIMIT 100").bind(userId).all();
  const referrals = (invited.results || []).map(p => ({
    name: p.username ? "@" + p.username : [p.first_name, p.last_name].filter(Boolean).join(" ") || "Игрок",
    joinedAt: p.created_at,
    bonusPaid: Boolean(p.bonus_paid)
  }));
  return { code: row.code, inviteUrl: "https://t.me/" + (env.BOT_USERNAME || "foodclickerbot") + "?start=ref_" + row.code, rewards: pending.results || [], referrals, referralCount: referrals.length };
}
export async function authorizedUser(request, env) {
  let body; try { body = await request.json(); } catch { return { error: json({ error: "invalid_json" }, 400) }; }
  const verified = await telegramUser(body.initData, env.BOT_TOKEN); if (!verified) return { error: json({ error: "telegram_auth_required" }, 401) };
  return { userId: String(verified.user.id), verified, body };
}
