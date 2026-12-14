import { z } from "zod";

export const CATEGORIES = ["kanji", "vocabulary", "grammar", "reading", "listening"] as const;
export const categorySchema = z.enum(CATEGORIES);
export type Category = z.infer<typeof categorySchema>;

export const userSettingsSchema = z.object({
  ui_language: z.string(),
  theme: z.enum(["light", "dark", "system"]),
  show_furigana: z.boolean(),
  daily_question_target: z.number().int(),
  timezone: z.string(),
  target_exam_date: z.string().nullable(),
});
export type UserSettings = z.infer<typeof userSettingsSchema>;

export const userSchema = z.object({
  id: z.string().uuid(),
  email: z.string(),
  display_name: z.string(),
  role: z.enum(["learner", "admin"]),
  is_demo: z.boolean(),
  created_at: z.string(),
  settings: userSettingsSchema.nullable().optional(),
});
export type User = z.infer<typeof userSchema>;

export const dashboardSchema = z.object({
  display_name: z.string(),
  is_demo: z.boolean(),
  timezone: z.string(),
  generated_at: z.string(),
  totals: z.object({
    questions_available: z.number(),
    questions_completed: z.number(),
    total_answers: z.number(),
    correct_answers: z.number(),
    accuracy_pct: z.number().nullable(),
    progress_pct: z.number(),
  }),
  streak: z.object({ current_days: z.number(), longest_days: z.number(), studied_today: z.boolean() }),
  daily_target: z.object({ target: z.number(), answered_today: z.number(), pct: z.number() }),
  weekly_activity: z.array(z.object({ date: z.string(), answered: z.number(), correct: z.number() })),
  category_performance: z.array(
    z.object({
      category: categorySchema,
      available: z.number(),
      answered: z.number(),
      correct: z.number(),
      accuracy_pct: z.number().nullable(),
    }),
  ),
  weakest_grammar: z.array(
    z.object({
      grammar_id: z.string(),
      pattern: z.string(),
      reading: z.string(),
      meaning_id: z.string(),
      attempts: z.number(),
      correct: z.number(),
      accuracy_pct: z.number(),
    }),
  ),
  recent_activity: z.array(
    z.object({
      answered_at: z.string(),
      question_code: z.string(),
      category: categorySchema,
      stem_excerpt: z.string(),
      is_correct: z.boolean(),
      mode: z.string(),
    }),
  ),
  recommendations: z.object({
    status: z.enum(["ok", "insufficient_data"]),
    min_attempts_required: z.number(),
    items: z.array(
      z.object({
        question_id: z.string(),
        code: z.string(),
        category: categorySchema,
        stem_excerpt: z.string(),
        difficulty: z.number(),
        reason: z.string(),
      }),
    ),
  }),
  upcoming_schedule: z.array(
    z.object({
      id: z.string(),
      scheduled_for: z.string(),
      kind: z.string(),
      title: z.string(),
      target_count: z.number().nullable(),
      completed: z.boolean(),
    }),
  ),
});
export type Dashboard = z.infer<typeof dashboardSchema>;

// Form schemas (sama dengan validasi backend)
/** Pesan validasi form auth, bisa diganti per bahasa (lihat src/locales). */
export type AuthFormMessages = {
  emailInvalid: string;
  passwordRequired: string;
  nameRequired: string;
  nameTooLong: string;
  passwordMin: string;
  passwordMax: string;
  passwordLetter: string;
  passwordDigit: string;
};

const AUTH_FORM_MESSAGES_ID: AuthFormMessages = {
  emailInvalid: "Format email tidak valid",
  passwordRequired: "Password wajib diisi",
  nameRequired: "Nama wajib diisi",
  nameTooLong: "Nama maksimal 80 karakter",
  passwordMin: "Minimal 10 karakter",
  passwordMax: "Maksimal 128 karakter",
  passwordLetter: "Harus mengandung huruf",
  passwordDigit: "Harus mengandung angka",
};

export function makeLoginFormSchema(m: AuthFormMessages = AUTH_FORM_MESSAGES_ID) {
  return z.object({
    email: z.string().email(m.emailInvalid),
    password: z.string().min(1, m.passwordRequired),
  });
}

export function makeRegisterFormSchema(m: AuthFormMessages = AUTH_FORM_MESSAGES_ID) {
  return z.object({
    display_name: z.string().trim().min(1, m.nameRequired).max(80, m.nameTooLong),
    email: z.string().email(m.emailInvalid),
    password: z
      .string()
      .min(10, m.passwordMin)
      .max(128, m.passwordMax)
      .regex(/[A-Za-z]/, m.passwordLetter)
      .regex(/\d/, m.passwordDigit),
  });
}

export const loginFormSchema = makeLoginFormSchema();
export const registerFormSchema = makeRegisterFormSchema();
