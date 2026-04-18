import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { PERSONA_PROMPTS } from "./prompts.js";
import { createOpenAICompatChatModel } from "./openaiCompatLlm.js";
import { messageContentToString, parseModelJson } from "./parseModelJson.js";
import { coercePersonaVision } from "./personaOutputCoerce.js";
import { createLogger } from "../utils/logger.js";

const personaLog = createLogger("persona");

/** @typedef {"scroller" | "value_seeker" | "emotional_viewer" | "sharer"} PersonaKey */

/** @type {readonly PersonaKey[]} */
export const PERSONA_KEYS = /** @type {const} */ ([
  "scroller",
  "value_seeker",
  "emotional_viewer",
  "sharer",
]);

/**
 * Run a single persona on the textual video description. Publishes
 * `persona.start` / `persona.complete` PubNub events and returns the coerced
 * `PersonaVisionSchema` object.
 *
 * @param {import("../config/env.js").env} env
 * @param {PersonaKey} personaKey
 * @param {string} description
 * @param {ReturnType<import("../services/pubnubPublisher.js").createRunPublisher>} pub
 * @param {string} simulationId
 * @returns {Promise<import("zod").infer<typeof import("./schemas.js").PersonaVisionSchema>>}
 */
export async function runPersona(env, personaKey, description, pub, simulationId) {
  await pub.publish({
    type: "persona.start",
    persona: personaKey,
    data: { simulation_id: simulationId },
  });

  const llm = createOpenAICompatChatModel(env, env.modelPersona, 0.35).withConfig({
    response_format: { type: "json_object" },
  });

  const res = await llm.invoke([
    new SystemMessage(PERSONA_PROMPTS[personaKey]),
    new HumanMessage(
      `Analyze the following video description as the ${personaKey} persona. You do not have direct access to the video; rely strictly on this description.\n\n--- VIDEO DESCRIPTION ---\n${description}\n--- END ---`,
    ),
  ]);

  const text = messageContentToString(res.content);

  /** @type {unknown} */
  let parsed;
  try {
    parsed = parseModelJson(text);
  } catch (e) {
    const hint = e instanceof Error ? e.message : String(e);
    personaLog.warn(`persona ${personaKey}: JSON parse failed (${hint}); coercing from empty.`);
    parsed = {};
  }

  const out = coercePersonaVision(parsed, personaKey);

  await pub.publish({
    type: "persona.complete",
    persona: personaKey,
    data: out,
  });

  return out;
}

/**
 * Convenience: run all four personas in parallel and return a map by key.
 *
 * @param {import("../config/env.js").env} env
 * @param {string} description
 * @param {ReturnType<import("../services/pubnubPublisher.js").createRunPublisher>} pub
 * @param {string} simulationId
 */
export async function runAllPersonas(env, description, pub, simulationId) {
  const entries = await Promise.all(
    PERSONA_KEYS.map(async (key) => {
      const result = await runPersona(env, key, description, pub, simulationId);
      return /** @type {const} */ ([key, result]);
    }),
  );
  return Object.fromEntries(entries);
}
