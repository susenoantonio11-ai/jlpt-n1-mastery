import { z } from "zod";
import { categorySchema } from "./schemas";
import { questionDetailSchema } from "./question-schemas";

export const enrichOutSchema = z.object({
  question: questionDetailSchema,
  key_status: z.string().nullable().optional(),
  skipped_human_content: z.array(z.string()).optional(),
  linked_grammar: z.array(z.string()).optional(),
});

export const aiStatusSchema = z.object({
  configured: z.boolean(),
  provider: z.string(),
  model: z.string().nullable(),
  daily_limit: z.number(),
  used_last_24h: z.number(),
  data_notice: z.string().nullable(),
});
export type AIStatus = z.infer<typeof aiStatusSchema>;

export const assistOutSchema = z.object({
  category: categorySchema,
  question_type: z.string().nullable(),
  difficulty: z.number(),
  translation_id: z.string(),
  explanation_id: z.string(),
  suggested_position: z.number().nullable(),
  answer_conflict: z.boolean(),
  issues: z.array(z.string()),
  grammar_patterns: z.array(z.string()),
  grammar_ids: z.array(z.string()),
  reading: z.string().nullable(),
  model: z.string(),
});
export type AssistOut = z.infer<typeof assistOutSchema>;

export const messageSchema = z.object({ id: z.string(), role: z.enum(["user", "assistant"]), content: z.string(), created_at: z.string() });
export type ChatMessage = z.infer<typeof messageSchema>;
export const conversationSchema = z.object({
  id: z.string(),
  title: z.string().nullable(),
  question_id: z.string().nullable(),
  model: z.string().nullable(),
  updated_at: z.string(),
});
export type Conversation = z.infer<typeof conversationSchema>;
export const conversationDetailSchema = conversationSchema.extend({ messages: z.array(messageSchema) });
export type ConversationDetail = z.infer<typeof conversationDetailSchema>;

export const grammarSchema = z.object({
  id: z.string(),
  code: z.string(),
  pattern: z.string(),
  reading: z.string(),
  meaning_id: z.string(),
  formation: z.string(),
  usage_notes: z.string().nullable(),
  formality: z.string().nullable(),
  nuance: z.string().nullable(),
  common_mistakes: z.string().nullable(),
  examples: z.array(z.record(z.string(), z.unknown())),
  jlpt_level: z.number(),
  origin: z.string(),
  verification_status: z.string(),
  question_count: z.number(),
});
export type Grammar = z.infer<typeof grammarSchema>;
export const grammarDetailSchema = grammarSchema.extend({
  related: z.array(z.object({ id: z.string(), pattern: z.string(), meaning_id: z.string(), relation_type: z.string(), note_id: z.string().nullable() })),
});
export type GrammarDetail = z.infer<typeof grammarDetailSchema>;

export const KEY_STATUS_LABEL: Record<string, string> = {
  agrees: "AI setuju dengan kunci jawaban",
  conflict: "AI tidak setuju dengan kunci jawaban. Periksa lagi soal ini.",
  ai_suggested: "Soal belum punya kunci. Pilihan AI hanya saran (Requires Verification).",
  ai_unsure: "AI tidak yakin jawaban mana yang benar.",
  unknown: "Soal belum punya kunci dan AI tidak yakin.",
};
