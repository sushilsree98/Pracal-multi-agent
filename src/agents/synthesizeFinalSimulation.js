import { FinalSimulationSchema } from "./schemas.js";

/** @typedef {"scroller" | "value_seeker" | "emotional_viewer" | "sharer"} PersonaKey */
/** @typedef {import("zod").infer<typeof import("./schemas.js").PersonaVisionSchema>} PersonaVision */

/** @type {readonly PersonaKey[]} */
const PERSONA_ORDER = ["scroller", "value_seeker", "emotional_viewer", "sharer"];

/** @param {PersonaKey} key */
function labelFor(key) {
  switch (key) {
    case "scroller":
      return "Scroller";
    case "value_seeker":
      return "Value Seeker";
    case "emotional_viewer":
      return "Emotional Viewer";
    case "sharer":
      return "Sharer";
  }
}

/**
 * @param {Record<PersonaKey, PersonaVision>} personas
 */
function countVerdicts(personas) {
  const counts = { engaged: 0, lost: 0, neutral: 0 };
  for (const key of PERSONA_ORDER) counts[personas[key].internal_verdict]++;

  /** @type {"engaged" | "lost" | "neutral"} */
  let majority = "neutral";
  let majorityCount = -1;
  for (const v of /** @type {const} */ (["engaged", "lost", "neutral"])) {
    if (counts[v] > majorityCount) {
      majority = v;
      majorityCount = counts[v];
    }
  }
  return { ...counts, majority, majorityCount };
}

/**
 * @param {Record<PersonaKey, PersonaVision>} personas
 */
function majorityLoad(personas) {
  const counts = { low: 0, medium: 0, high: 0 };
  for (const key of PERSONA_ORDER) counts[personas[key].cognitive_load_hint]++;
  if (counts.high > counts.low && counts.high > counts.medium) return "high";
  if (counts.low > counts.high && counts.low > counts.medium) return "low";
  return "medium";
}

/** @param {string} s */
function trimLine(s, max = 400) {
  const t = String(s ?? "").trim();
  return t.length > max ? `${t.slice(0, max - 1)}\u2026` : t;
}

/**
 * @param {Record<PersonaKey, PersonaVision>} personas
 * @returns {string[]}
 */
function buildSharedIssues(personas) {
  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {string[]} */
  const out = [];
  for (const key of PERSONA_ORDER) {
    const first = personas[key].key_observations[0];
    if (!first) continue;
    const line = `${labelFor(key)}: ${trimLine(first, 220)}`;
    const dedupeKey = line.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push(line);
  }
  if (out.length === 0) {
    out.push("No consistent issues surfaced across personas.");
  }
  return out.slice(0, 8);
}

/**
 * @param {Record<PersonaKey, PersonaVision>} personas
 * @returns {{ line: string }[]}
 */
function buildConflictIndex(personas) {
  /** @type {{ line: string }[]} */
  const lines = [];
  for (let i = 0; i < PERSONA_ORDER.length; i++) {
    for (let j = i + 1; j < PERSONA_ORDER.length; j++) {
      const a = PERSONA_ORDER[i];
      const b = PERSONA_ORDER[j];
      const va = personas[a].internal_verdict;
      const vb = personas[b].internal_verdict;
      if (va !== vb) {
        lines.push({
          line: `${labelFor(a)} (${va}) vs ${labelFor(b)} (${vb})`,
        });
      }
    }
  }
  if (lines.length === 0) {
    const shared = personas[PERSONA_ORDER[0]].internal_verdict;
    lines.push({ line: `All four personas align on "${shared}".` });
  }
  return lines.slice(0, 8);
}

/**
 * @param {"engaged" | "lost" | "neutral"} majority
 * @param {{ engaged: number; lost: number; neutral: number }} counts
 */
function verdictSentence(majority, counts) {
  if (counts.engaged === 4) return "Unanimous win: all four personas are engaged.";
  if (counts.lost === 4) return "Unanimous miss: all four personas are lost.";
  if (majority === "engaged") {
    return `Majority engaged (${counts.engaged}/4) — content resonates with most of the audience.`;
  }
  if (majority === "lost") {
    return `Majority lost (${counts.lost}/4) — content fails to hold most of the audience.`;
  }
  return `Mixed reactions (engaged ${counts.engaged}, lost ${counts.lost}, neutral ${counts.neutral}) — no clear consensus.`;
}

/**
 * @param {"engaged" | "lost" | "neutral"} majority
 */
function consensusToneLabel(majority) {
  if (majority === "engaged") return "Positive";
  if (majority === "lost") return "Negative";
  return "Mixed";
}

/**
 * Deterministically turn the four persona outputs into a schema-valid
 * `FinalSimulationSchema` object. No LLM call, no I/O.
 *
 * @param {{ personas: Record<PersonaKey, PersonaVision> }} input
 */
export function synthesizeFinalSimulation({ personas }) {
  const counts = countVerdicts(personas);
  const load = majorityLoad(personas);
  const sharedIssues = buildSharedIssues(personas);
  const conflictIndex = buildConflictIndex(personas);

  const agreementRatioText = `${counts.majorityCount}/4 personas are ${counts.majority}`;
  const verdict = verdictSentence(counts.majority, counts);

  const consensusPct = Math.round((counts.majorityCount / 4) * 100);
  const consensusSummary = `${consensusPct}% consensus: ${consensusToneLabel(counts.majority)}`;

  const loadExplanation =
    PERSONA_ORDER.map((k) => `${labelFor(k)}: ${personas[k].cognitive_load_hint}`).join("; ") +
    ` \u2192 majority ${load}`;

  const winLossMap = PERSONA_ORDER.map((k) => {
    const v = personas[k].internal_verdict;
    const label =
      v === "engaged"
        ? "\u2705 Engaged"
        : v === "lost"
          ? "\u274C Lost"
          : "\u2796 Neutral";
    return {
      persona: labelFor(k),
      result: /** @type {"engaged" | "lost" | "neutral"} */ (v),
      label,
    };
  });

  const audienceReactions = {
    scroller: trimLine(personas.scroller.one_line_quote, 600),
    value_seeker: trimLine(personas.value_seeker.one_line_quote, 600),
    emotional_viewer: trimLine(personas.emotional_viewer.one_line_quote, 600),
    sharer: trimLine(personas.sharer.one_line_quote, 600),
  };

  return FinalSimulationSchema.parse({
    conflict_engine: {
      agreement_ratio_text: agreementRatioText,
      shared_issues: sharedIssues,
      verdict,
    },
    audience_reactions: audienceReactions,
    cognitive_load_score: {
      level: load,
      explanation: loadExplanation,
    },
    consensus_score: {
      percentage: consensusPct,
      summary: consensusSummary,
    },
    audience_conflict_index: conflictIndex,
    persona_win_loss_map: winLossMap,
  });
}
