/**
 * Download a URL and return the response as a Buffer.
 * @param {string} url
 * @returns {Promise<Buffer>}
 */
export async function downloadToBuffer(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Download failed: HTTP ${res.status} for ${url}`);
  }
  const arrayBuf = await res.arrayBuffer();
  return Buffer.from(arrayBuf);
}

/**
 * Build multimodal user content blocks for Gemini (video as data URL).
 * Used ONLY by persona tools — the orchestrator must not see inline video bytes.
 * @param {string} videoBase64
 * @param {string} videoUrl
 * @param {string | null} caption
 */
export function buildVideoContentBlocks(videoBase64, videoUrl, caption) {
  /** @type {Array<Record<string, unknown>>} */
  const blocks = [];
  if (caption) {
    blocks.push({ type: "text", text: `Post caption: "${caption}"` });
  }
  blocks.push({
    type: "text",
    text: `Video source URL (reference): ${videoUrl}\nAnalyze the attached video from the perspective you are given.`,
  });
  blocks.push({
    type: "image_url",
    image_url: { url: `data:video/mp4;base64,${videoBase64}` },
  });
  return blocks;
}

/**
 * Build text-only context blocks for the orchestrator's HumanMessage.
 * Never contains inline video bytes — avoids reshipping megabytes on every
 * follow-up `chat.completions` turn after tool calls.
 * @param {string} videoUrl
 * @param {string | null} caption
 * @param {string} orchestratorHint
 */
export function buildOrchestratorContextBlocks(videoUrl, caption, orchestratorHint) {
  /** @type {Array<Record<string, unknown>>} */
  const blocks = [];
  if (caption) {
    blocks.push({ type: "text", text: `Post caption: "${caption}"` });
  }
  blocks.push({
    type: "text",
    text: `Video source URL (reference only — persona tools analyze the actual video internally): ${videoUrl}`,
  });
  blocks.push({ type: "text", text: orchestratorHint });
  return blocks;
}
