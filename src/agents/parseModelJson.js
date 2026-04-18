/**
 * Flatten LangChain message content (string or multimodal blocks) to plain text.
 * @param {unknown} content
 * @returns {string}
 */
export function messageContentToString(content) {
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    const parts = [];
    for (const block of content) {
      if (typeof block === "string") parts.push(block);
      else if (block && typeof block === "object" && "type" in block) {
        const b = /** @type {{ type?: string; text?: string }} */ (block);
        if (b.type === "text" && typeof b.text === "string") parts.push(b.text);
      }
    }
    return parts.join("\n").trim();
  }
  return "";
}

/**
 * Parse first JSON object from model text (optional ```json fences, extra prose).
 * @param {string} raw
 * @returns {unknown}
 */
export function parseModelJson(raw) {
  let s = raw.trim();
  const fence = /^```(?:json)?\s*\n?([\s\S]*?)\n?```\s*$/im;
  const m = s.match(fence);
  if (m) s = m[1].trim();
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start < 0 || end <= start) {
    throw new SyntaxError("No JSON object found in model output");
  }
  s = s.slice(start, end + 1);
  return JSON.parse(s);
}
