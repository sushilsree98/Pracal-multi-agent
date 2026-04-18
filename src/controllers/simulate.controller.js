import { env } from "../config/env.js";
import { runSimulationJob } from "../agents/runSimulation.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("simulateController");

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * POST /simulate — internal only (CRUD server).
 */
export async function startSimulation(req, res) {
  if (!env.internalToken) {
    return res.status(503).json({
      error: "INTERNAL_TOKEN is not configured",
      details:
        "Set INTERNAL_TOKEN or MULTI_AGENT_INTERNAL_TOKEN in this service's .env to match MULTI_AGENT_INTERNAL_TOKEN on the CRUD server.",
    });
  }

  const token = (req.headers["x-internal-token"] ?? "").trim();
  if (token !== env.internalToken) {
    return res.status(401).json({
      error: "Unauthorized",
      details:
        "X-Internal-Token must exactly match INTERNAL_TOKEN (or MULTI_AGENT_INTERNAL_TOKEN) on this server — same value as backend MULTI_AGENT_INTERNAL_TOKEN.",
    });
  }

  const body = req.body ?? {};
  const simulationId = typeof body.simulation_id === "string" ? body.simulation_id.trim() : "";
  const userUid = typeof body.user_uid === "string" ? body.user_uid.trim() : "";
  const channel = typeof body.channel === "string" ? body.channel.trim() : "";
  const videoUrl = typeof body.video_url === "string" ? body.video_url.trim() : "";
  const mediaUid =
    body.media_uid !== undefined && body.media_uid !== null && typeof body.media_uid === "string"
      ? body.media_uid.trim()
      : "";
  const caption =
    body.caption !== undefined && body.caption !== null && typeof body.caption === "string"
      ? body.caption
      : null;

  if (!simulationId || !UUID_RE.test(simulationId)) {
    return res.status(400).json({ error: "Invalid simulation_id" });
  }
  if (!userUid || !UUID_RE.test(userUid)) {
    return res.status(400).json({ error: "Invalid user_uid" });
  }
  if (!channel) {
    return res.status(400).json({ error: "channel is required" });
  }
  if (!videoUrl) {
    return res.status(400).json({ error: "video_url is required" });
  }
  if (mediaUid && !UUID_RE.test(mediaUid)) {
    return res.status(400).json({ error: "Invalid media_uid" });
  }

  if (!env.llmApiKey) {
    return res.status(503).json({
      error: "LLM_API_KEY is not configured",
      details:
        "Set LLM_API_KEY (or legacy GOOGLE_API_KEY) and LLM_BASE_URL like the CRUD server (see backend .env.example).",
    });
  }

  const job = {
    env,
    simulationId,
    userUid,
    channel,
    videoUrl,
    caption,
    mediaUid: mediaUid || null,
  };

  void runSimulationJob(job).catch((e) => {
    const msg = e instanceof Error ? e.message : String(e);
    log.error(`unhandled simulation error: ${msg}`);
  });

  return res.status(202).json({ ok: true, accepted: true, simulation_id: simulationId });
}
