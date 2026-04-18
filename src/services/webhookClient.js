import { createLogger } from "../utils/logger.js";

const log = createLogger("webhookClient");

/**
 * @param {import("../config/env.js").env} env
 * @param {string} simulationId
 * @param {unknown} result
 * @param {{ ok: boolean, error?: string }} status
 * @param {string | null} [mediaUid]
 */
export async function postSimulationWebhook(env, simulationId, result, status, mediaUid = null) {
  if (!env.backendWebhookUrl) {
    log.warn("BACKEND_WEBHOOK_URL not set; skipping webhook");
    return;
  }
  const body = JSON.stringify({
    simulation_id: simulationId,
    result,
    status,
    media_uid: mediaUid,
  });
  try {
    const res = await fetch(env.backendWebhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(env.webhookSecret ? { "X-Webhook-Secret": env.webhookSecret } : {}),
      },
      body,
    });
    if (!res.ok) {
      const t = await res.text();
      log.error(`webhook HTTP ${res.status}: ${t.slice(0, 500)}`);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log.error(`webhook request failed: ${msg}`);
  }
}
