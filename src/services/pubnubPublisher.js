import PubNub from "pubnub";
import { createLogger } from "../utils/logger.js";

const log = createLogger("pubnubPublisher");

/**
 * @param {import("../config/env.js").env} env
 * @param {string} channel
 * @param {string} simulationId
 * @param {string} userUid
 */
export function createRunPublisher(env, channel, simulationId, userUid) {
  if (!env.pubnubPublishKey || !env.pubnubSubscribeKey) {
    return {
      /** @param {Record<string, unknown>} message */
      async publish(message) {
        log.warn(`PubNub not configured; skip publish type=${message.type}`);
      },
    };
  }

  const client = new PubNub({
    publishKey: env.pubnubPublishKey,
    subscribeKey: env.pubnubSubscribeKey,
    uuid: `multi-agent-${simulationId}`,
  });

  return {
    /**
     * @param {Record<string, unknown>} message
     */
    async publish(message) {
      const envelope = {
        ...message,
        simulation_id: simulationId,
        user_uid: userUid,
        channel,
        t: Date.now(),
      };
      try {
        await client.publish({ channel, message: envelope });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        log.error(`publish failed: ${msg}`);
      }
    },
  };
}
