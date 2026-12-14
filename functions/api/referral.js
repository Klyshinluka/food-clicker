import { authorizedUser, configureBot, getPlayerAndReferrals, json } from "../_lib.js";
export async function onRequestPost({ request, env }) {
  if (!env.BOT_TOKEN) return json({ error: "bot_not_configured" }, 503);
  try {
    const bot = await configureBot(env);
    let body = {};
    try { body = await request.clone().json(); } catch {}
    if (!body.initData) return json({ ok: true, botConfigured: bot.webhookReady, webhookReplaced: bot.webhookReplaced });
    if (!env.DB) return json({ error: "referrals_not_configured" }, 503);
    const auth = await authorizedUser(request, env);
    if (auth.error) return auth.error;
    const startParam = auth.verified.startParam || auth.body.startParam || "";
    const result = await getPlayerAndReferrals(env, auth.userId, startParam, auth.verified.user);
    result.botConfigured = bot.webhookReady;
    result.webhookReplaced = bot.webhookReplaced;
    return json(result);
  } catch (error) {
    console.error("Referral processing failed", error);
    return json({ error: String(error.message || "referral_service_unavailable") }, 503);
  }
}
