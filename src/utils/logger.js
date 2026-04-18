/**
 * @param {string} scope
 */
export function createLogger(scope) {
  return {
    /** @param {string} msg */
    info(msg) {
      console.info(`[${scope}] ${msg}`);
    },
    /** @param {string} msg */
    warn(msg) {
      console.warn(`[${scope}] ${msg}`);
    },
    /**
     * @param {string} msg
     * @param {Record<string, unknown>} [details]
     */
    error(msg, details) {
      if (details != null && Object.keys(details).length > 0) {
        let serialized = "";
        try {
          serialized = JSON.stringify(details, null, 2);
        } catch {
          serialized = String(details);
        }
        console.error(`[${scope}] ${msg}\n${serialized}`);
      } else {
        console.error(`[${scope}] ${msg}`);
      }
    },
  };
}
