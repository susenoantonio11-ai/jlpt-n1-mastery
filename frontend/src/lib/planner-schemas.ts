import { z } from "zod";
import { activeIntl, tNowRaw } from "@/lib/i18n/runtime";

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
  start_at: z.string(),
  end_at: z.string(),
  minutes: z.number(),
});
export type PlanItem = z.infer<typeof planItemSchema>;

export const planPrefsSchema = z.object({
  jlpt_level: z.number(),
  start_time: z.string(),
  session_minutes: z.number(),
  break_minutes: z.number(),
  intensity: z.enum(["relaxed", "normal", "intensive"]),
  reminder_minutes: z.number(),
  study_days: z.array(z.number()).optional(),
  daily_questions: z.number().optional(),
  focus: z.array(z.string()).optional(),
  mock_every_weeks: z.number().optional(),
});
export type PlanPrefs = z.infer<typeof planPrefsSchema>;

export const plannerSchema = z.object({
  today: z.string(),
  timezone: z.string(),
  srs_due: z.number(),
  items: z.array(planItemSchema),
  today_items: z.array(planItemSchema),
  plan: z
    .object({
      id: z.string(),
      title: z.string(),
      starts_on: z.string(),
      ends_on: z.string().nullable(),
      weekly_schedule: planPrefsSchema,
      created_at: z.string(),
      days_to_exam: z.number().nullable(),
      total_items: z.number(),
      done_items: z.number(),
      past_items: z.number(),
      past_done: z.number(),
    })
    .nullable(),
  summary: z.object({
    streak_current: z.number(),
    streak_longest: z.number(),
    studied_today: z.boolean(),
    sessions_done: z.number(),
    sessions_missed: z.number(),
    minutes_done: z.number(),
    week_total: z.number(),
    week_done: z.number(),
    week_minutes_planned: z.number(),
    week_minutes_done: z.number(),
    by_kind: z.array(z.object({ kind: z.string(), total: z.number(), done: z.number(), past: z.number(), past_done: z.number() })),
    accuracy: z.array(
      z.object({ category: z.string(), answered: z.number(), correct: z.number(), accuracy_pct: z.number().nullable() }),
    ),
  }),
});
export type Planner = z.infer<typeof plannerSchema>;

export const draftSchema = z.object({
  title: z.string(),
  starts_on: z.string(),
  ends_on: z.string(),
  weeks: z.number(),
  study_days: z.number(),
  total_items: z.number(),
  total_minutes: z.number(),
  by_kind: z.record(z.string(), z.number()),
  weights: z.record(z.string(), z.number()),
  accuracy_used: z.record(z.string(), z.number()),
  method: z.string(),
  items: z.array(
    z.object({
      scheduled_for: z.string(),
      kind: z.string(),
      title: z.string(),
      target_count: z.number().nullable(),
      start_at: z.string(),
      end_at: z.string(),
      minutes: z.number(),
    }),
  ),
});
export type PlanDraft = z.infer<typeof draftSchema>;

/** Gaya per jenis sesi: warna lembut, satu keluarga warna per kategori. */
export const KIND_STYLE: Record<string, { label: string; jp: string; chip: string; bar: string; dot: string }> = {
  vocabulary: { get label() { return tNowRaw("plan.kind.vocabulary"); }, jp: "語彙", chip: "bg-[#eaf1fb] text-[#2f5b8f] border-[#c9daf0]", bar: "bg-[#6f9bd0]", dot: "bg-[#6f9bd0]" },
  kanji: { get label() { return tNowRaw("plan.kind.kanji"); }, jp: "漢字", chip: "bg-[#fdeceb] text-[#a3172a] border-[#f1c9c4]", bar: "bg-[#d0313a]", dot: "bg-[#d0313a]" },
  grammar: { get label() { return tNowRaw("plan.kind.grammar"); }, jp: "文法", chip: "bg-[#f3ecfa] text-[#6b3f99] border-[#ddcdee]", bar: "bg-[#9a78c4]", dot: "bg-[#9a78c4]" },
  reading: { get label() { return tNowRaw("plan.kind.reading"); }, jp: "読解", chip: "bg-[#e9f5f1] text-[#2c6b58] border-[#c6e3d9]", bar: "bg-[#5ea58c]", dot: "bg-[#5ea58c]" },
  listening: { get label() { return tNowRaw("plan.kind.listening"); }, jp: "聴解", chip: "bg-[#fbf3e4] text-[#8a5a12] border-[#eedcb8]", bar: "bg-[#d3a24a]", dot: "bg-[#d3a24a]" },
  review: { get label() { return tNowRaw("plan.kind.review"); }, jp: "復習", chip: "bg-[#fbeef3] text-[#97325a] border-[#efcfdc]", bar: "bg-[#cf7096]", dot: "bg-[#cf7096]" },
  mock_exam: { get label() { return tNowRaw("plan.kind.mock_exam"); }, jp: "模試", chip: "bg-[#ecedf7] text-[#3b4377] border-[#d3d6ec]", bar: "bg-[#6c74ad]", dot: "bg-[#6c74ad]" },
};
export const kindStyle = (k: string) => KIND_STYLE[k] ?? KIND_STYLE.review;

/** Jam lokal "HH:MM" dari datetime ber-offset (backend sudah mengirim dalam zona waktu user). */
export const hhmm = (s: string) => s.slice(11, 16);
export const minutesOfDay = (s: string) => Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16));

export const isoDate = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDate(d);
};
export const weekStartOf = (s: string) => addDays(s, -((new Date(`${s}T00:00:00Z`).getUTCDay() + 6) % 7));
/** Nama hari singkat (0 = Senin) dalam bahasa aktif. */
export const dowShort = (i: number) =>
  new Intl.DateTimeFormat(activeIntl(), { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, 1 + i)));
export const fmtDate = (s: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(activeIntl(), { ...opts, timeZone: "UTC" }).format(new Date(`${s}T00:00:00Z`));
export const fmtMinutes = (m: number) => {
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h ? (r ? tNowRaw("plan.hm", { h, m: r }) : tNowRaw("plan.h", { h })) : tNowRaw("plan.m", { m: r });
};
