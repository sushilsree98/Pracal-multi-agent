import { createLogger } from "../utils/logger.js";
import { extractRootHttp, flattenCauseChain, formatCauseMessage } from "../utils/serializeError.js";
import { downloadToBuffer, buildVideoContentBlocks } from "../services/videoLoader.js";
import { normalizeVideoBytesForVision } from "../services/videoNormalize.js";
import { createRunPublisher } from "../services/pubnubPublisher.js";
import { postSimulationWebhook } from "../services/webhookClient.js";
import { runDescribeVideo } from "./describeVideoTool.js";
import { runAllPersonas } from "./personaTools.js";
import { synthesizeFinalSimulation } from "./synthesizeFinalSimulation.js";

const log = createLogger("runSimulation");

/** @param {unknown} err */
function summarizeInvokeError(err) {
  /** @type {Record<string, unknown>} */
  const out = {};
  if (err && typeof err === "object") {
    const o = /** @type {Record<string, unknown>} */ (err);
    if (typeof o.status === "number") out.status = o.status;
    if (typeof o.statusCode === "number") out.statusCode = o.statusCode;
    if (typeof o.code === "string") out.code = o.code;
    if (typeof o.lc_error_code === "string") out.lc_error_code = o.lc_error_code;
    const response = o.response;
    if (response && typeof response === "object") {
      const r = /** @type {Record<string, unknown>} */ (response);
      if (typeof r.status === "number") out.responseStatus = r.status;
      const data = r.data;
      if (data !== undefined) {
        const text = typeof data === "string" ? data : JSON.stringify(data);
        out.responseBodyPreview = text.slice(0, 2000);
      }
    }
  }
  out.causeChain = flattenCauseChain(err, 8);
  out.rootHttp = extractRootHttp(err);
  out.causeMessage = formatCauseMessage(err);
  return out;
}

/**
 * Linear simulation pipeline: describe video once, run four personas in
 * parallel on the description text, then synthesize a final simulation via
 * the validator. No agent/ReAct orchestration, so the heavy multimodal model
 * is called exactly once per simulation.
 *
 * @param {object} params
 * @param {import("../config/env.js").env} params.env
 * @param {string} params.simulationId
 * @param {string} params.userUid
 * @param {string} params.channel
 * @param {string} params.videoUrl
 * @param {string | null} [params.caption]
 * @param {string | null} [params.mediaUid]
 */
export async function runSimulationJob(params) {
  const { env, simulationId, userUid, channel, videoUrl, caption, mediaUid } = params;
  const pub = createRunPublisher(env, channel, simulationId, userUid);

  try {
    await pub.publish({ type: "run.started", data: { video_url: videoUrl } });
    log.info(`simulation ${simulationId} download start`);

    let buf = await downloadToBuffer(videoUrl);
    buf = await normalizeVideoBytesForVision(buf);
    const b64 = buf.toString("base64");
    const videoBlocks = buildVideoContentBlocks(b64, videoUrl, caption ?? null);

    await pub.publish({ type: "pipeline.started", data: {} });

    const description = await runDescribeVideo(env, videoBlocks, pub, simulationId);
    if (!description) {
      throw new Error("describe_video returned empty description; cannot run personas");
    }

    const personas = await runAllPersonas(env, description, pub, simulationId);

    const final = synthesizeFinalSimulation({ personas });

    await pub.publish({ type: "pipeline.completed", data: {} });
    await pub.publish({ type: "final", data: final });
    await postSimulationWebhook(env, simulationId, final, { ok: true }, mediaUid ?? null);
    log.info(`simulation ${simulationId} completed`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const details = summarizeInvokeError(err);
    log.error(msg, details);
    await pub.publish({ type: "error", data: { message: msg } });
    await postSimulationWebhook(env, simulationId, null, { ok: false, error: msg }, mediaUid ?? null);
  }
}
