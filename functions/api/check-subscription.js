import { telegramUser, json } from "../_lib.js";
const ALLOWED_CHANNELS = new Set(["@nytibr", "@foodclickernews"]);
export async function onRequestPost({ request, env }) {
  if (!env.BOT_TOKEN) return json({ error: "bot_not_configured" }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ error: "invalid_json" }, 400); }
  const channel = ALLOWED_CHANNELS.has(body.channel) ? body.channel : null;
  if (!channel) return json({ error: "channel_not_allowed" }, 400);
  const verified = await telegramUser(body.initData, env.BOT_TOKEN);
  if (!verified) return json({ error: "telegram_auth_required" }, 401);
  try {
    const response = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/getChatMember", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: channel, user_id: Number(verified.user.id) })
    });
    const result = await response.json();
    if (!response.ok || !result.ok) {
      console.error("Channel membership check failed", response.status, result.description || "unknown_error");
      return json({ error: "membership_check_unavailable" }, 503);
    }
    const member = result.result;
    const subscribed = ["creator", "administrator", "member"].includes(member.status) || (member.status === "restricted" && member.is_member === true);
    return json({ subscribed, channelUrl: "https://t.me/" + channel.slice(1) });
  } catch (error) {
    console.error("Channel membership check failed", error);
    return json({ error: "membership_check_unavailable" }, 503);
  }
}

