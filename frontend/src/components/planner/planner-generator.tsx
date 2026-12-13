"use client";

import { useState } from "react";
import { toast } from "sonner";
import { CalendarCheck, Info, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { api } from "@/lib/api";
import {
  type PlanDraft,
  type Planner,
  addDays,
  draftSchema,
  fmtDate,
  fmtMinutes,
  hhmm,
  kindStyle,
  plannerSchema,
} from "@/lib/planner-schemas";
import { cn } from "@/lib/utils";

const DAYS = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
const SUBJECTS = ["vocabulary", "kanji", "grammar", "reading", "listening"] as const;
const INTENSITY = {
  relaxed: { label: "Santai", daily: 12 },
  normal: { label: "Normal", daily: 20 },
  intensive: { label: "Intensif", daily: 35 },
} as const;
type Intensity = keyof typeof INTENSITY;

export const pill =
  "h-10 rounded-full border bg-white/90 px-4 font-semibold text-[#a3172a] shadow-sm hover:bg-white dark:bg-white/10 dark:text-[#ffb3b9]";

export function PlanGenerator({ data, onSaved }: { data: Planner; onSaved: (p: Planner) => void }) {
  const pr = data.plan?.weekly_schedule;
  const [level, setLevel] = useState(pr?.jlpt_level ?? 1);
  const [exam, setExam] = useState(data.plan?.ends_on ?? addDays(data.today, 120));
  const [days, setDays] = useState<number[]>(pr?.study_days ?? [0, 1, 2, 3, 4, 5]);
  const [startTime, setStartTime] = useState(pr?.start_time ?? "19:00");
  const [session, setSession] = useState(pr?.session_minutes ?? 45);
  const [brk, setBrk] = useState(pr?.break_minutes ?? 10);
  const [intensity, setIntensity] = useState<Intensity>(pr?.intensity ?? "normal");
  const [daily, setDaily] = useState(pr?.daily_questions ?? 20);
  const [focus, setFocus] = useState<string[]>(pr?.focus ?? []);
  const [mockEvery, setMockEvery] = useState(pr?.mock_every_weeks ?? 1);
  const [reminder, setReminder] = useState(pr?.reminder_minutes ?? 15);
  const [draft, setDraft] = useState<PlanDraft | null>(null);
  const [busy, setBusy] = useState<"preview" | "save" | null>(null);

  const body = {
    exam_date: exam,
    study_days: days,
    daily_questions: daily,
    focus,
    mock_every_weeks: mockEvery,
    jlpt_level: level,
    start_time: startTime,
    session_minutes: session,
    break_minutes: brk,
    intensity,
    reminder_minutes: reminder,
  };
  const change = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setDraft(null);
  };

  async function preview() {
    setBusy("preview");
    try {
      setDraft(await api("/planner/preview", draftSchema, { method: "POST", body }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal membuat draf");
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setBusy("save");
    try {
      const r = await api("/planner/plans", plannerSchema, { method: "POST", body });
      toast.success("Rencana belajar disimpan");
      setDraft(null);
      onSaved(r);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menyimpan rencana");
    } finally {
      setBusy(null);
    }
  }

  const firstDays = draft ? [...new Set(draft.items.map((i) => i.scheduled_for))].slice(0, 7) : [];

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card className="rounded-3xl">
        <CardContent className="space-y-4">
          <div>
            <h2 className="font-serif text-lg font-semibold">Preferensi Belajar</h2>
            <p className="text-muted-foreground text-xs">Isi target dan waktu luangmu. Draf bisa ditinjau dulu sebelum disimpan.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Target JLPT" htmlFor="gen-level">
              <NativeSelect id="gen-level" value={level} onChange={(e) => change(setLevel)(Number(e.target.value))}>
                {[5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={n}>
                    N{n}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Tanggal ujian" htmlFor="gen-exam" hint="JLPT umumnya Minggu pertama Juli dan Desember. Cek jlpt.jp.">
              <Input id="gen-exam" type="date" min={addDays(data.today, 1)} value={exam} onChange={(e) => change(setExam)(e.target.value)} />
            </Field>
          </div>
          <Field label="Hari belajar">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Hari belajar">
              {DAYS.map((d, i) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={days.includes(i)}
                  onClick={() => change(setDays)(days.includes(i) ? days.filter((x) => x !== i) : [...days, i].sort())}
                  className={cn(
                    "h-9 min-w-11 rounded-full border px-3 text-sm font-semibold transition-colors",
                    days.includes(i) ? "vk-red border-transparent text-white" : "bg-white/80 dark:bg-white/5",
                  )}
                >
                  {d}
                </button>
              ))}
            </div>
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Jam mulai" htmlFor="gen-start">
              <Input id="gen-start" type="time" value={startTime} onChange={(e) => e.target.value && change(setStartTime)(e.target.value)} />
            </Field>
            <Field label="Durasi sesi (menit)" htmlFor="gen-session">
              <NativeSelect id="gen-session" value={session} onChange={(e) => change(setSession)(Number(e.target.value))}>
                {[15, 25, 30, 45, 60, 90, 120].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Jeda (menit)" htmlFor="gen-break">
              <NativeSelect id="gen-break" value={brk} onChange={(e) => change(setBrk)(Number(e.target.value))}>
                {[0, 5, 10, 15, 20, 30].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Intensitas" htmlFor="gen-int">
              <NativeSelect
                id="gen-int"
                value={intensity}
                onChange={(e) => {
                  const v = e.target.value as Intensity;
                  change(setIntensity)(v);
                  setDaily(INTENSITY[v].daily);
                }}
              >
                {Object.entries(INTENSITY).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Soal per hari" htmlFor="gen-daily">
              <Input
                id="gen-daily"
                type="number"
                min={5}
                max={200}
                value={daily}
                onChange={(e) => change(setDaily)(Math.max(5, Math.min(200, Number(e.target.value) || 5)))}
              />
            </Field>
            <Field label="Mock exam tiap" htmlFor="gen-mock">
              <NativeSelect id="gen-mock" value={mockEvery} onChange={(e) => change(setMockEvery)(Number(e.target.value))}>
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n} minggu
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <Field label="Materi prioritas (kosong = kanji, kosakata, tata bahasa, membaca)">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Materi prioritas">
              {SUBJECTS.map((s) => {
                const st = kindStyle(s);
                const on = focus.includes(s);
                return (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={on}
                    onClick={() => change(setFocus)(on ? focus.filter((x) => x !== s) : [...focus, s])}
                    className={cn("h-9 rounded-full border px-3 text-sm font-semibold transition-colors", on ? st.chip : "bg-white/80 dark:bg-white/5")}
                  >
                    {st.label} <span lang="ja" className="font-serif-jp text-xs opacity-75">{st.jp}</span>
                  </button>
                );
              })}
            </div>
          </Field>
          <Field label="Pengingat di file kalender (.ics)" htmlFor="gen-rem">
            <NativeSelect id="gen-rem" value={reminder} onChange={(e) => setReminder(Number(e.target.value))}>
              <option value={0}>Tanpa pengingat</option>
              {[5, 10, 15, 30, 60].map((n) => (
                <option key={n} value={n}>
                  {n} menit sebelum sesi
                </option>
              ))}
            </NativeSelect>
          </Field>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button className="vk-red h-10 rounded-full border-transparent px-5 font-semibold" disabled={!days.length || busy !== null} onClick={() => void preview()} data-testid="gen-preview">
              {busy === "preview" ? <Loader2 className="animate-spin" /> : draft ? <RefreshCw /> : <Sparkles />}
              {draft ? "Buat ulang draf" : "Buat draf jadwal"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="rounded-3xl">
        <CardContent className="space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="font-serif text-lg font-semibold">Draf Jadwal</h2>
              <p className="text-muted-foreground text-xs">Belum tersimpan sampai kamu menekan Simpan rencana.</p>
            </div>
          </div>
          <p className="flex gap-2 rounded-2xl border border-[#eedcb8] bg-[#fbf3e4]/80 p-3 text-xs text-[#6b4a10] dark:bg-amber-500/10 dark:text-amber-200">
            <Info className="mt-0.5 size-4 shrink-0" />
            <span>
              Jadwal dibuat berbasis aturan, bukan AI: kategori dengan akurasi lebih rendah (minimal 10 jawaban) mendapat porsi lebih banyak, review SRS tiap hari
              belajar, mock exam di hari belajar terakhir tiap minggu, dan minggu terakhir sebelum ujian hanya review plus mock penuh. Maksimal 16 minggu dijadwalkan
              sekaligus.
            </span>
          </p>
          {!draft ? (
            <p className="text-muted-foreground py-10 text-center text-sm">Atur preferensi lalu tekan Buat draf jadwal.</p>
          ) : (
            <div className="space-y-4" data-testid="gen-draft">
              <p className="font-semibold">{draft.title}</p>
              <div className="grid grid-cols-3 gap-2 text-center">
                <Mini label="Hari belajar" value={String(draft.study_days)} />
                <Mini label="Total sesi" value={String(draft.total_items)} />
                <Mini label="Total waktu" value={fmtMinutes(draft.total_minutes)} />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(draft.by_kind).map(([k, n]) => (
                  <span key={k} className={cn("rounded-full border px-2 py-0.5 text-xs font-semibold", kindStyle(k).chip)}>
                    {kindStyle(k).label} {n}
                  </span>
                ))}
              </div>
              {Object.keys(draft.accuracy_used).length > 0 ? (
                <p className="text-muted-foreground text-xs">
                  Akurasi yang dipakai:{" "}
                  {Object.entries(draft.accuracy_used)
                    .map(([k, v]) => `${kindStyle(k).label} ${v}%`)
                    .join(", ")}
                  .
                </p>
              ) : (
                <p className="text-muted-foreground text-xs">Belum ada kategori dengan 10 jawaban, jadi porsi kategori dibagi rata.</p>
              )}
              <div>
                <p className="mb-2 text-xs font-semibold">7 hari belajar pertama</p>
                <ul className="max-h-72 space-y-2 overflow-y-auto pr-1">
                  {firstDays.map((d) => (
                    <li key={d} className="rounded-2xl border bg-white/70 p-2.5 dark:bg-white/5">
                      <p className="text-xs font-semibold">{fmtDate(d, { weekday: "long", day: "numeric", month: "short" })}</p>
                      <ul className="mt-1 space-y-0.5">
                        {draft.items
                          .filter((i) => i.scheduled_for === d)
                          .map((i, n) => (
                            <li key={n} className="flex items-center gap-2 text-xs tabular-nums">
                              <span className={cn("size-2 rounded-full", kindStyle(i.kind).dot)} />
                              {hhmm(i.start_at)}–{hhmm(i.end_at)} · {i.title}
                            </li>
                          ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button className="vk-red h-10 rounded-full border-transparent px-5 font-semibold" disabled={busy !== null} onClick={() => void save()} data-testid="gen-save">
                  {busy === "save" ? <Loader2 className="animate-spin" /> : <CalendarCheck />} Simpan rencana
                </Button>
                <Button variant="outline" className={pill} onClick={() => setDraft(null)}>
                  Batal
                </Button>
              </div>
              {data.plan && <p className="text-muted-foreground text-xs">Rencana aktif sekarang akan dinonaktifkan dan diganti rencana ini.</p>}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Field({ label, htmlFor, hint, children }: { label: string; htmlFor?: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor} className="text-xs font-semibold">
        {label}
      </Label>
      {children}
      {hint && <p className="text-muted-foreground text-[11px]">{hint}</p>}
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border bg-white/75 p-2 dark:bg-white/5">
      <p className="text-muted-foreground text-[11px]">{label}</p>
      <p className="text-base font-bold tabular-nums">{value}</p>
    </div>
  );
}
