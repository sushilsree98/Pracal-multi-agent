import { PersonaVisionSchema } from "./schemas.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("personaVision");

/** @param {unknown} v */
function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** @param {unknown} v */
function asString(v) {
  if (typeof v === "string") return v.trim();
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return "";
}

/** @param {unknown} v */
function asStringArray(v, max = 8) {
  if (Array.isArray(v)) {
    const out = [];
    for (const item of v) {
      if (typeof item === "string" && item.trim()) out.push(item.trim());
      else if (item !== null && typeof item === "object") out.push(JSON.stringify(item).slice(0, 400));
      if (out.length >= max) break;
    }
    return out;
  }
  return [];
}

/** @param {unknown} v */
function asNumber01(v) {
  if (typeof v === "number" && Number.isFinite(v)) {
    if (v > 1 && v <= 100) return Math.min(1, v / 100);
    return Math.min(1, Math.max(0, v));
  }
  if (typeof v === "string") {
    const n = Number.parseFloat(v);
    if (Number.isFinite(n)) return asNumber01(n);
  }
  return null;
}

/** @param {string | null | undefined} s */
function normalizeVerdict(s) {
  if (!s) return null;
  const t = s.toLowerCase().trim();
  if (t === "engaged" || t === "lost" || t === "neutral") return t;
  if (t.includes("lost") || t.includes("bounce") || t.includes("skip")) return "lost";
  if (t.includes("engage") || t.includes("hook") || t.includes("watch")) return "engaged";
  return null;
}

/** @param {string | null | undefined} s */
function normalizeLoad(s) {
  if (!s) return null;
  const t = s.toLowerCase().trim();
  if (t === "low" || t === "medium" || t === "high") return t;
  if (t.includes("heavy") || t.includes("high")) return "high";
  if (t.includes("light") || t.includes("easy") || t.includes("low")) return "low";
  return null;
}

/**
 * @param {unknown} raw
 * @param {"scroller" | "value_seeker" | "emotional_viewer" | "sharer"} personaKey
 */
export function coercePersonaVision(raw, personaKey) {
  const src = isPlainObject(raw) ? { .../** @type {Record<string, unknown>} */ (raw) } : {};

  let observations = asStringArray(src.key_observations);
  if (observations.length === 0) {
    const extra = [];
    if (typeof src.reason === "string" && src.reason.trim()) extra.push(src.reason.trim().slice(0, 500));
    if (typeof src.identity_signal === "string" && src.identity_signal.trim()) {
      extra.push(`Identity signal: ${src.identity_signal.trim().slice(0, 200)}`);
    }
    if (typeof src.social_currency === "string" && src.social_currency.trim()) {
      extra.push(`Social currency: ${src.social_currency.trim().slice(0, 200)}`);
    }
    if (typeof src.embarrassment_risk === "string" && src.embarrassment_risk.trim()) {
      extra.push(`Embarrassment risk: ${src.embarrassment_risk.trim().slice(0, 200)}`);
    }
    observations = extra.slice(0, 8);
  }

  let verdict =
    normalizeVerdict(asString(src.internal_verdict)) ??
    (typeof src.shareable === "boolean" ? (src.shareable ? "engaged" : "lost") : null) ??
    "neutral";

  let quote = asString(src.one_line_quote);
  if (!quote) {
    quote =
      asString(src.reason) ||
      asString(src.quote) ||
      asString(src.summary) ||
      asString(src.takeaway) ||
      asString(src.verdict) ||
      "";
  }
  quote = quote.slice(0, 800) || "No one-line summary from model.";

  if (observations.length === 0) {
    observations = ["No structured observations from model."];
  }

  const load =
    normalizeLoad(asString(src.cognitive_load_hint)) ??
    normalizeLoad(asString(src.cognitive_load)) ??
    "medium";

  const conf = asNumber01(src.confidence) ?? 0.5;

  const candidate = {
    persona_key: personaKey,
    internal_verdict: verdict,
    one_line_quote: quote,
    key_observations: observations,
    cognitive_load_hint: load,
    confidence: conf,
  };

  const tried = PersonaVisionSchema.safeParse(candidate);
  if (tried.success) return tried.data;

  const keys = isPlainObject(raw) ? Object.keys(/** @type {object} */ (raw)).slice(0, 20).join(", ") : typeof raw;
  log.warn(`persona ${personaKey}: schema still invalid after coerce; using defaults. Source keys: ${keys}`);

  return PersonaVisionSchema.parse({
    persona_key: personaKey,
    internal_verdict: "neutral",
    one_line_quote: "Model output could not be mapped; defaulted.",
    key_observations: ["No structured observations from model."],
    cognitive_load_hint: "medium",
    confidence: 0.5,
  });
}
