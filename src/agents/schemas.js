import { z } from "zod";

/** Single persona vision output (from persona tools). */
export const PersonaVisionSchema = z.object({
  persona_key: z.enum(["scroller", "value_seeker", "emotional_viewer", "sharer"]),
  internal_verdict: z.enum(["engaged", "lost", "neutral"]),
  one_line_quote: z.string(),
  key_observations: z.array(z.string()).min(1).max(8),
  cognitive_load_hint: z.enum(["low", "medium", "high"]),
  confidence: z.number().min(0).max(1),
});

/** Validator / persisted simulation payload. */
export const FinalSimulationSchema = z.object({
  conflict_engine: z.object({
    agreement_ratio_text: z.string(),
    shared_issues: z.array(z.string()).min(1),
    verdict: z.string(),
  }),
  audience_reactions: z.object({
    scroller: z.string(),
    value_seeker: z.string(),
    emotional_viewer: z.string(),
    sharer: z.string(),
  }),
  cognitive_load_score: z.object({
    level: z.enum(["low", "medium", "high"]),
    explanation: z.string(),
  }),
  consensus_score: z.object({
    percentage: z.number().min(0).max(100),
    summary: z.string(),
  }),
  audience_conflict_index: z.array(
    z.object({
      line: z.string(),
    }),
  ),
  persona_win_loss_map: z.array(
    z.object({
      persona: z.string(),
      result: z.enum(["engaged", "lost", "neutral"]),
      label: z.string(),
    }),
  ),
});
