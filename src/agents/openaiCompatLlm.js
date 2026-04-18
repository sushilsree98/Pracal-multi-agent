import { ChatOpenAI } from "@langchain/openai";

/**
 * OpenAI-compatible chat model (same pattern as backend `LLM_BASE_URL` + `LLM_API_KEY`).
 * Works with Gemini’s OpenAI adapter or any other OpenAI-compatible endpoint.
 *
 * @param {import("../config/env.js").env} env
 * @param {string} modelId
 * @param {number} [temperature]
 */
export function createOpenAICompatChatModel(env, modelId, temperature = 0.3) {
  return new ChatOpenAI({
    model: modelId,
    apiKey: env.llmApiKey,
    temperature,
    // OpenAI SDK honors Retry-After and applies exponential backoff on 429/5xx.
    // Default is 2; bumping to 5 covers transient rate-limit bursts gracefully.
    maxRetries: 5,
    configuration: {
      baseURL: env.llmBaseUrl,
    },
  });
}
