import { authorizedUser, configureBot, getPlayerAndReferrals, json } from "../_lib.js";
export async function onRequestPost({ request, env }) {
  if (!env.DB || !env.BOT_TOKEN) return json({ error: "referrals_not_configured" }, 503);
  const auth = await authorizedUser(request, env);
  if (auth.error) return auth.error;
  try {
    const bot = await configureBot(env);
    const startParam = auth.verified.startParam || auth.body.startParam || "";
    const result = await getPlayerAndReferrals(env, auth.userId, startParam);
    result.botConfigured = bot.webhookReady;
    result.botWebhookConflict = bot.webhookConflict;
    return json(result);
  } catch (error) {
    console.error("Referral processing failed", error);
    return json({ error: "referral_service_unavailable" }, 503);
  }
}
