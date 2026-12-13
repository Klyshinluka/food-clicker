import { authorizedUser, json } from "../../_lib.js";

export async function onRequestPost({ request, env }) {
  if (!env.DB || !env.BOT_TOKEN) return json({ error: "referrals_not_configured" }, 503);
  const auth = await authorizedUser(request, env);
  if (auth.error) return auth.error;
  const body = await request.json().catch(() => ({}));
  const ids = Array.isArray(body.ids) ? body.ids.filter(id => typeof id === "string" && id.length < 100).slice(0, 20) : [];
  try {
    if (ids.length) await env.DB.batch(ids.map(id => env.DB.prepare("UPDATE rewards SET claimed_at = ? WHERE id = ? AND telegram_id = ? AND claimed_at IS NULL").bind(Date.now(), id, auth.userId)));
    return json({ claimed: true });
  } catch (error) {
    console.error("Referral reward acknowledgement failed", error);
    return json({ error: "referral_service_unavailable" }, 503);
  }
}
