import { validTelegramWebhook, json } from "./_lib.js";
const APP_URL = "https://food-clicker.pages.dev/";
export async function onRequestPost({ request, env }) {
  if (!env.BOT_TOKEN) return json({ error: "bot_not_configured" }, 503);
  if (!(await validTelegramWebhook(request, env.BOT_TOKEN))) return json({ error: "unauthorized" }, 403);
  let update;
  try { update = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  const message = update.message;
  const match = message?.chat?.type === "private" && typeof message.text === "string"
    ? /^\/start(?:@\w+)?(?:\s+(\S+))?/i.exec(message.text)
    : null;
  if (!match) return json({ ok: true });
  const payload = /^ref_[a-z0-9]{6,20}$/i.test(match[1] || "") ? match[1] : "";
  const appUrl = APP_URL + (payload ? "?ref=" + encodeURIComponent(payload) : "");
  const text = "Привет! 🍩 Это Food Clicker — кликер про еду. Нажимай на пончик, собирай монеты, покупай улучшения и открывай новые продукты. Нажми кнопку ниже, чтобы начать играть!";
  try {
    const response = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/sendMessage", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: message.chat.id,
        text,
        reply_markup: { inline_keyboard: [[{ text: "🎮 Открыть Food Clicker", web_app: { url: appUrl } }]] }
      })
    });
    if (!response.ok) console.error("Telegram welcome message failed", response.status);
  } catch (error) {
    console.error("Telegram welcome message failed", error);
  }
  return json({ ok: true });
}
