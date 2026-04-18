import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { DESCRIBE_VIDEO_SYSTEM } from "./prompts.js";
import { createOpenAICompatChatModel } from "./openaiCompatLlm.js";
import { messageContentToString } from "./parseModelJson.js";
import { createLogger } from "../utils/logger.js";

const describeLog = createLogger("describeVideo");

/**
 * Send the video to a multimodal LLM exactly once and return a thorough
 * textual description for downstream persona analyses. Publishes
 * `describe.start` / `describe.complete` PubNub events.
 *
 * @param {import("../config/env.js").env} env
 * @param {Array<Record<string, unknown>>} videoBlocks
 * @param {ReturnType<import("../services/pubnubPublisher.js").createRunPublisher>} pub
 * @param {string} simulationId
 * @returns {Promise<string>}
 */
export async function runDescribeVideo(env, videoBlocks, pub, simulationId) {
  await pub.publish({
    type: "describe.start",
    data: { simulation_id: simulationId },
  });

  const llm = createOpenAICompatChatModel(env, env.modelDescriber, 0.2);

  const res = await llm.invoke([
    new SystemMessage(DESCRIBE_VIDEO_SYSTEM),
    new HumanMessage({ content: videoBlocks }),
  ]);

  const text = messageContentToString(res.content).trim();

  if (!text) {
    describeLog.warn("runDescribeVideo returned empty text");
  }

  await pub.publish({
    type: "describe.complete",
    data: { simulation_id: simulationId, chars: text.length },
  });

  return text;
}
