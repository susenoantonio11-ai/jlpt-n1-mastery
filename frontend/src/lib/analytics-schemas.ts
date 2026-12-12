import { z } from "zod";
import { categorySchema } from "./schemas";

const dayPoint = z.object({ date: z.string(), answered: z.number(), correct: z.number(), accuracy_pct: z.number().nullable() });

export const analyticsSchema = z.object({
  range_days: z.number(),
  timezone: z.string(),
  total_answered: z.number(),
  total_correct: z.number(),
  accuracy_pct: z.number().nullable(),
  active_days: z.number(),
  daily: z.array(dayPoint),
  weekly: z.array(dayPoint),
  categories: z.array(
    z.object({
      category: categorySchema,
      available: z.number(),
      answered: z.number(),
      correct: z.number(),
      accuracy_pct: z.number().nullable(),
      avg_time_s: z.number().nullable(),
    }),
  ),
  difficulties: z.array(z.object({ difficulty: z.number(), answered: z.number(), correct: z.number(), accuracy_pct: z.number().nullable() })),
  grammar: z.array(
    z.object({ grammar_id: z.string(), pattern: z.string(), meaning_id: z.string().nullable(), attempts: z.number(), correct: z.number(), accuracy_pct: z.number() }),
  ),
  weak_questions: z.array(
    z.object({
      question_id: z.string(),
      code: z.string(),
      category: categorySchema,
      stem_excerpt: z.string(),
      attempts: z.number(),
      correct: z.number(),
      last_answered_at: z.string(),
    }),
  ),
  srs: z.object({ tracked: z.number(), new: z.number(), young: z.number(), mature: z.number(), due_now: z.number(), forecast: z.array(dayPoint) }),
  mocks: z.array(
    z.object({
      session_id: z.string(),
      submitted_at: z.string(),
      title: z.string(),
      total: z.number(),
      correct: z.number(),
      sections: z.array(z.record(z.string(), z.unknown())),
    }),
  ),
  insights: z.array(z.object({ kind: z.string(), text: z.string(), evidence: z.string() })),
  insights_status: z.enum(["ok", "insufficient_data"]),
  min_answers_for_insights: z.number(),
});
export type Analytics = z.infer<typeof analyticsSchema>;

export const planItemSchema = z.object({
  id: z.string(),
  scheduled_for: z.string(),
  kind: z.string(),
  title: z.string(),
  target_count: z.number().nullable(),
  progress: z.number(),
  done: z.boolean(),
  manual_done: z.boolean(),
  href: z.string(),
});
export type PlanItem = z.infer<typeof planItemSchema>;

export const plannerSchema = z.object({
  today: z.string(),
  srs_due: z.number(),
  items: z.array(planItemSchema),
  plan: z
    .object({
      id: z.string(),
      title: z.string(),
      starts_on: z.string(),
      ends_on: z.string().nullable(),
      weekly_schedule: z.record(z.string(), z.unknown()),
      created_at: z.string(),
      days_to_exam: z.number().nullable(),
      total_items: z.number(),
      done_items: z.number(),
      past_items: z.number(),
      past_done: z.number(),
    })
    .nullable(),
});
export type Planner = z.infer<typeof plannerSchema>;
