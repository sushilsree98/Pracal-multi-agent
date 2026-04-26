import dotenv from "dotenv";

dotenv.config();

const port = Number.parseInt(process.env.PORT ?? "4100", 10);
const nodeEnv = process.env.NODE_ENV ?? "development";

// Align with backend: LLM_API_KEY + LLM_BASE_URL (Gemini OpenAI adapter by default).
const llmApiKey = (process.env.LLM_API_KEY ?? process.env.GOOGLE_API_KEY ?? "").trim();
const llmBaseUrlRaw =
  process.env.LLM_BASE_URL ?? "https://generativelanguage.googleapis.com/v1beta/openai/";
const llmBaseUrl = String(llmBaseUrlRaw).trim();

const modelOrchestrator = (process.env.MODEL_ORCHESTRATOR ?? "gemini-3-flash-preview").trim();
const modelPersona = (process.env.MODEL_PERSONA ?? "gemini-3.1-flash-lite-preview").trim();
// Describer must be multimodal (sees video bytes once per simulation). Defaults
// to the orchestrator's vision-capable model.
const modelDescriber = (process.env.MODEL_DESCRIBER ?? modelOrchestrator).trim();
const pubnubPublishKey = (process.env.PUBNUB_PUBLISH_KEY ?? "").trim();
const pubnubSubscribeKey = (process.env.PUBNUB_SUBSCRIBE_KEY ?? "").trim();
// Same secret as backend MULTI_AGENT_INTERNAL_TOKEN (either env name is accepted here).
const internalToken = (
  process.env.INTERNAL_TOKEN ??
  process.env.MULTI_AGENT_INTERNAL_TOKEN ??
  ""
).trim();
const backendWebhookUrl = (process.env.BACKEND_WEBHOOK_URL ?? "").trim();
const webhookSecret = (process.env.WEBHOOK_SECRET ?? "").trim();

/** @type {"off" | "summary" | "full"} */
function parseAgentTrace(raw) {
  const v = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (!v || v === "0" || v === "false" || v === "off" || v === "no") return "off";
  if (v === "full" || v === "verbose" || v === "2") return "full";
  return "summary";
}

const agentTrace = parseAgentTrace(process.env.AGENT_TRACE);

const maxSimulationConcurrency = Number.parseInt(
  process.env.MAX_SIMULATION_CONCURRENCY ?? "2",
  10,
);
const maxSimulationQueueSize = Number.parseInt(
  process.env.MAX_SIMULATION_QUEUE_SIZE ?? "20",
  10,
);

export const env = {
  port: Number.isFinite(port) ? port : 4100,
  nodeEnv,
  llmApiKey,
  llmBaseUrl,
  modelOrchestrator,
  modelPersona,
  modelDescriber,
  pubnubPublishKey,
  pubnubSubscribeKey,
  internalToken,
  backendWebhookUrl,
  webhookSecret,
  agentTrace,
  maxSimulationConcurrency:
    Number.isFinite(maxSimulationConcurrency) && maxSimulationConcurrency > 0
      ? maxSimulationConcurrency
      : 2,
  maxSimulationQueueSize:
    Number.isFinite(maxSimulationQueueSize) && maxSimulationQueueSize > 0
      ? maxSimulationQueueSize
      : 20,
};
