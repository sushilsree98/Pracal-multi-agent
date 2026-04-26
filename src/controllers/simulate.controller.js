import { env } from "../config/env.js";
import { runSimulationJob } from "../agents/runSimulation.js";
import { createRunPublisher } from "../services/pubnubPublisher.js";
import { getQueue } from "../queue/jobQueue.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("simulateController");

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// ── Singleton queue + PubNub position broadcasting ────────────────────

const queue = getQueue({
  maxConcurrency: env.maxSimulationConcurrency,
  maxQueueSize: env.maxSimulationQueueSize,
});

/**
 * Map of simulationId → PubNub publisher so we can broadcast queue-position
 * updates to the correct channel even while the job is still waiting.
 * @type {Map<string, ReturnType<typeof createRunPublisher>>}
 */
const publisherMap = new Map();

// When positions shift (a job starts/finishes), notify every waiting job's channel.
queue.onPositionChange((updates) => {
  for (const { simulationId, position } of updates) {
    const pub = publisherMap.get(simulationId);
    if (pub) {
      void pub
        .publish({ type: "queue.position", data: { position } })
        .catch(() => {});
    }
  }
});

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

  // Create a PubNub publisher early so we can send queue.position events
  // before the simulation pipeline actually starts.
  const pub = createRunPublisher(env, channel, simulationId, userUid);
  publisherMap.set(simulationId, pub);

  const runFn = async () => {
    try {
      await runSimulationJob(job);
    } finally {
      publisherMap.delete(simulationId);
    }
  };

  try {
    const { position, queueDepth } = queue.enqueue(simulationId, job, runFn);

    // If the job is queued (not running immediately), send an initial position event.
    if (position > 0) {
      void pub
        .publish({ type: "queue.position", data: { position } })
        .catch(() => {});
    }

    return res.status(202).json({
      ok: true,
      accepted: true,
      simulation_id: simulationId,
      queue_position: position,
      queue_depth: queueDepth,
    });
  } catch (err) {
    publisherMap.delete(simulationId);
    const statusCode = err.statusCode ?? 500;
    const msg = err instanceof Error ? err.message : "Failed to enqueue simulation";
    log.error(`enqueue error: ${msg}`);
    return res.status(statusCode).json({ error: msg });
  }
}

/**
 * GET /simulate/:id/status — queue position check.
 */
export async function getSimulationQueueStatus(req, res) {
  const rawId = req.params?.id;
  if (typeof rawId !== "string" || !rawId.trim() || !UUID_RE.test(rawId.trim())) {
    return res.status(400).json({ error: "Invalid id" });
  }

  const token = (req.headers["x-internal-token"] ?? "").trim();
  if (!env.internalToken || token !== env.internalToken) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const id = rawId.trim();
  const position = queue.getPosition(id);
  const stats = queue.getStats();

  return res.status(200).json({
    simulation_id: id,
    queue_position: position,
    queue_running: stats.running,
    queue_waiting: stats.waiting,
    queue_total: stats.total,
  });
}
