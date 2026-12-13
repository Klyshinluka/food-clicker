import { authorizedUser, getPlayerAndReferrals, json } from "../_lib.js";
export async function onRequestPost({ request, env }) {
  if (!env.DB || !env.BOT_TOKEN) return json({ error: "referrals_not_configured" }, 503);
  const auth = await authorizedUser(request, env);
  if (auth.error) return auth.error;
  try { return json(await getPlayerAndReferrals(env, auth.userId, auth.verified.startParam)); }
  catch (error) { console.error("Referral processing failed", error); return json({ error: "referral_service_unavailable" }, 503); }
}
