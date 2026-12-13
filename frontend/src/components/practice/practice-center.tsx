"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  BarChart3,
  BookOpen,
  Bookmark,
  CalendarClock,
  Check,
  ChevronRight,
  CircleCheck,
  Clock,
  FileCheck2,
  GraduationCap,
  History,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  Shuffle,
  SquarePen,
  X,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { api } from "@/lib/api";
import { CATEGORY_LABEL, MODE_LABEL } from "@/lib/labels";
import {
  availabilitySchema,
  PRACTICE_MODES,
  sessionBriefSchema,
  sessionSchema,
  type Availability,
  type SessionBrief,
} from "@/lib/practice-schemas";
import { bankSummarySchema, type BankSummary } from "@/lib/question-schemas";
import type { Category } from "@/lib/schemas";
import { cn } from "@/lib/utils";

const CATS: Category[] = ["kanji", "vocabulary", "grammar", "reading", "listening"];
type Mode = (typeof PRACTICE_MODES)[number]["value"];

const MODE_ICON: Record<Mode, typeof BookOpen> = {
  learning: BookOpen,
  exam: GraduationCap,
  review: RefreshCw,
  random: Shuffle,
  bookmark: Bookmark,
};

const STATUS_LABEL: Record<SessionBrief["status"], string> = {
  in_progress: "Berjalan",
  submitted: "Selesai",
  expired: "Waktu habis",
  abandoned: "Ditinggalkan",
};

const fmt = (n: number) => n.toLocaleString("id-ID");
const pct = (a: number, b: number) => (b ? Math.round((a * 100) / b) : 0);
const HISTORY_LIMIT = 3;

export function PracticeCenter() {
  const router = useRouter();
  const params = useSearchParams();
  // Tautan dari Study Planner / Analytics: ?mode=review&category=grammar&count=15
  const qMode = params.get("mode");
  const qCat = params.get("category");
  const [mode, setMode] = useState<Mode>(PRACTICE_MODES.some((m) => m.value === qMode) ? (qMode as Mode) : "learning");
  const [cats, setCats] = useState<Category[]>(CATS.includes(qCat as Category) ? [qCat as Category] : []);
  const [diff, setDiff] = useState<number[]>([]);
  const [count, setCount] = useState(Math.max(1, Math.min(100, Number(params.get("count")) || 10)));
  const [timer, setTimer] = useState<number | "">("");
  const [unverified, setUnverified] = useState(false);
  const [avail, setAvail] = useState<Availability | null>(null);
  const [bank, setBank] = useState<BankSummary | null>(null);
  const [history, setHistory] = useState<SessionBrief[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api(`/practice/availability?include_unverified_keys=${unverified}`, availabilitySchema)
      .then(setAvail)
      .catch(() => setAvail(null));
  }, [unverified]);

  useEffect(() => {
    api("/practice/sessions?limit=20", sessionBriefSchema.array())
      .then((r) => setHistory(r.filter((s) => s.mode !== "mock")))
      .catch(() => setHistory([]));
    // Progres "Sudah Dikerjakan" memakai ringkasan Question Bank yang sama
    api("/questions/bank-summary", bankSummarySchema)
      .then(setBank)
      .catch(() => setBank(null));
  }, []);

  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const pool = (() => {
    if (!avail) return null;
    if (mode === "review") return avail.due + avail.wrong;
    if (mode === "bookmark") return avail.bookmarked;
    if (!cats.length) return avail.total;
    return cats.reduce((n, c) => n + (avail.by_category[c] ?? 0), 0);
  })();

  async function start() {
    setBusy(true);
    try {
      const s = await api("/practice/sessions", sessionSchema, {
        method: "POST",
        body: {
          mode,
          count,
          time_limit_minutes: mode === "exam" && timer ? Number(timer) : null,
          filters: { categories: cats, difficulty: diff, include_unverified_keys: unverified },
        },
      });
      router.push(`/practice/session/${s.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal memulai sesi");
      setBusy(false);
    }
  }

  const reviewCount = avail ? avail.due + avail.wrong : null;
  const catFilterable = mode !== "review" && mode !== "bookmark";

  return (
    <div className="manabi-glass manabi-gion">
      <SceneBackdrop theme="gion" />
      {/* Satu kolom selebar panel Mode Latihan: ringkasan dan riwayat berhenti di tepi kanan yang sama */}
      <div className="w-full max-w-[920px]">
        <header className="mb-4 inline-flex max-w-full items-start gap-3 rounded-2xl bg-[rgb(52_28_30/0.46)] px-4 py-3 text-white shadow-[0_10px_30px_rgb(40_16_16/0.18)] backdrop-blur-md sm:px-5 dark:bg-[rgb(18_12_14/0.62)]">
          <SquarePen className="mt-1 size-7 shrink-0 sm:size-8" aria-hidden />
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Practice Center</h1>
            <p className="mt-1 text-sm text-white/90">Latihan dari bank soalmu sendiri. Hanya soal yang punya kunci jawaban yang bisa dinilai.</p>
          </div>
        </header>

        <section aria-label="Statistik latihan" className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat icon={<Layers className="size-6" />} tone="bg-[#ece4fb] text-[#6b45c6]" label="Total Soal" hint="Bisa dinilai" value={avail ? fmt(avail.total) : null} />
          <Stat
            icon={<CircleCheck className="size-6" />}
            tone="bg-[#dff3e6] text-[#1f8a4c]"
            label="Sudah Dikerjakan"
            value={bank ? fmt(bank.answered_questions) : null}
            percent={bank ? pct(bank.answered_questions, bank.total_questions) : null}
            bar="bg-[#22a35a]"
          />
          <Stat
            icon={<Clock className="size-6" />}
            tone="bg-[#fff0d6] text-[#d9822b]"
            label="Perlu Review"
            hint="Jatuh tempo SRS + terakhir salah"
            value={reviewCount !== null ? fmt(reviewCount) : null}
            percent={avail && reviewCount !== null ? pct(reviewCount, avail.total) : null}
            bar="bg-[#f08a1c]"
          />
          <Stat icon={<Bookmark className="size-6" />} tone="bg-[#fde3e6] text-[#c62835]" label="Bookmark" value={avail ? fmt(avail.bookmarked) : null} />
        </section>

        {avail && avail.total === 0 && (
          <Alert className="bg-card mb-4">
            <AlertTitle>Belum ada soal yang bisa dinilai</AlertTitle>
            <AlertDescription>
              Tambahkan soal di Question Bank atau impor dokumen. Soal tanpa kunci dari sumber hanya ikut bila kamu menyalakan opsi kunci saran AI di bawah.
            </AlertDescription>
          </Alert>
        )}

        <section aria-labelledby="mode-title" className="bg-card mb-4 rounded-2xl border p-4 sm:p-5">
          <h2 id="mode-title" className="mb-3 text-lg font-bold">
            Mode Latihan
          </h2>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" role="radiogroup" aria-label="Mode latihan">
            {PRACTICE_MODES.map((m) => {
              const Icon = MODE_ICON[m.value];
              const on = mode === m.value;
              return (
                <button
                  key={m.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setMode(m.value)}
                  className={cn(
                    "focus-visible:ring-ring flex flex-col justify-start rounded-xl border bg-white/80 p-3 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none dark:bg-white/5",
                    on ? "border-primary ring-primary/40 ring-2" : "hover:bg-white dark:hover:bg-white/10",
                  )}
                >
                  <span className="flex items-center gap-2 font-bold">
                    <Icon className={cn("size-5 shrink-0", on ? "text-primary" : "text-[#5b6bd6]")} aria-hidden />
                    {m.label}
                  </span>
                  <span className="text-muted-foreground mt-1.5 block text-xs leading-snug">{m.desc}</span>
                </button>
              );
            })}
          </div>

          <h3 className="mt-5 mb-2 font-bold">Kategori Soal</h3>
          {catFilterable ? (
            <>
              <div className="flex flex-wrap gap-2" aria-label="Kategori soal">
                {CATS.map((c) => {
                  const on = cats.includes(c);
                  return (
                    <button
                      key={c}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setCats(toggle(cats, c))}
                      className={cn(
                        "focus-visible:ring-ring inline-flex items-center gap-2 rounded-lg border bg-white/85 px-3 py-1.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none dark:bg-white/5",
                        on && "border-primary/60",
                      )}
                    >
                      <span
                        className={cn(
                          "grid size-4.5 place-items-center rounded-[5px] border",
                          on ? "bg-primary border-primary text-primary-foreground" : "border-muted-foreground/50",
                        )}
                        aria-hidden
                      >
                        {on && <Check className="size-3.5" strokeWidth={3} />}
                      </span>
                      {CATEGORY_LABEL[c].id}
                      <span lang="ja" className="text-muted-foreground">
                        {CATEGORY_LABEL[c].ja}
                      </span>
                      {avail && <span className="text-muted-foreground text-xs tabular-nums">({avail.by_category[c] ?? 0})</span>}
                    </button>
                  );
                })}
              </div>
              <p className="text-muted-foreground mt-1.5 text-xs">Tidak memilih kategori berarti semua kategori ikut.</p>
            </>
          ) : (
            <p className="text-muted-foreground text-sm">Mode ini memakai semua kategori sesuai daftar {mode === "review" ? "review" : "bookmark"} kamu.</p>
          )}

          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_auto_1fr]">
            <div className="space-y-1.5">
              <Label htmlFor="level">Level JLPT</Label>
              <NativeSelect id="level" disabled aria-describedby="level-note" className="w-full">
                <option>Semua Level</option>
              </NativeSelect>
              <p id="level-note" className="text-muted-foreground text-xs">
                Belum tersedia: soal belum menyimpan level JLPT, jadi semua level ikut.
              </p>
            </div>
            <fieldset className="space-y-1.5">
              <legend className="mb-1.5 text-sm font-medium">Tingkat Kesulitan</legend>
              <div className="flex gap-1.5">
                {[1, 2, 3, 4, 5].map((d) => (
                  <Button
                    key={d}
                    type="button"
                    size="icon"
                    variant={diff.includes(d) ? "default" : "outline"}
                    aria-pressed={diff.includes(d)}
                    aria-label={`Kesulitan ${d}`}
                    onClick={() => setDiff(toggle(diff, d))}
                    className="rounded-lg"
                  >
                    {d}
                  </Button>
                ))}
              </div>
              <p className="text-muted-foreground text-xs">Bisa pilih lebih dari satu. Kosong berarti semua.</p>
            </fieldset>
            <div className={cn("grid gap-3", mode === "exam" && "grid-cols-2 sm:col-span-2 lg:col-span-1")}>
              <div className="space-y-1.5">
                <Label htmlFor="count">Jumlah Soal</Label>
                <Input
                  id="count"
                  type="number"
                  min={1}
                  max={100}
                  value={count}
                  onChange={(e) => setCount(Math.max(1, Math.min(100, Number(e.target.value) || 1)))}
                />
              </div>
              {mode === "exam" && (
                <div className="space-y-1.5">
                  <Label htmlFor="timer">Batas waktu (menit)</Label>
                  <Input
                    id="timer"
                    type="number"
                    min={1}
                    max={240}
                    value={timer}
                    placeholder="Tanpa batas"
                    onChange={(e) => setTimer(e.target.value ? Math.max(1, Math.min(240, Number(e.target.value))) : "")}
                  />
                </div>
              )}
            </div>
          </div>

          <div className="mt-5 grid gap-2">
            <div className="flex items-start gap-3 rounded-xl border bg-white/75 p-3 dark:bg-white/5">
              <Switch id="unverified" checked={unverified} onCheckedChange={setUnverified} />
              <div>
                <Label htmlFor="unverified">Ikutkan soal dengan kunci saran AI</Label>
                <p className="text-muted-foreground text-xs">
                  Kunci jenis ini belum diverifikasi dan bisa salah. Hasil penilaiannya ditandai &quot;AI Suggested Answer (Requires Verification)&quot;.
                  {avail ? ` Saat ini ada ${avail.unverified_keys} soal seperti ini.` : ""}
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3 rounded-xl border border-dashed bg-white/50 p-3 opacity-80 dark:bg-white/5" aria-disabled>
              <Switch id="ai-pick" checked={false} disabled aria-describedby="ai-pick-note" />
              <div>
                <Label htmlFor="ai-pick" className="flex flex-wrap items-center gap-2">
                  Gunakan AI untuk memilih soal (Rekomendasi)
                  <Badge variant="outline">Belum tersedia</Badge>
                </Label>
                <p id="ai-pick-note" className="text-muted-foreground text-xs">
                  Pemilihan soal saat ini acak dari soal yang cocok filter. Untuk fokus ke soal lemah, pakai mode Review.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <p className="flex items-center gap-2 text-sm font-medium" aria-live="polite">
              <FileCheck2 className="text-primary size-4 shrink-0" aria-hidden />
              {pool === null
                ? "Menghitung soal tersedia..."
                : `${fmt(pool)} soal cocok dengan pilihanmu${pool < count ? `, sesi akan berisi ${fmt(pool)} soal` : `, ${count} soal siap untuk latihan`}.`}
            </p>
            <Button size="lg" onClick={start} disabled={busy || pool === 0}>
              {busy ? <Loader2 className="animate-spin" /> : <Play />} Mulai latihan
            </Button>
          </div>
        </section>

        <div className="grid gap-4 md:grid-cols-2">
          <section aria-labelledby="bank-title" className="bg-card rounded-2xl border p-4">
            <h2 id="bank-title" className="mb-3 flex items-center gap-2 font-bold">
              <BarChart3 className="size-5" aria-hidden /> Ringkasan Bank Soal
            </h2>
            {avail ? (
              <div className="grid grid-cols-2 gap-2">
                <Mini icon={<FileCheck2 className="size-4" />} label="Bisa dinilai" value={avail.total} />
                <Mini icon={<CalendarClock className="size-4 text-[#5b6bd6]" />} label="Jatuh tempo SRS" value={avail.due} />
                <Mini icon={<X className="size-4 text-[#c62835]" />} label="Terakhir salah" value={avail.wrong} />
                <Mini icon={<Bookmark className="size-4 text-[#c62835]" />} label="Bookmark" value={avail.bookmarked} />
              </div>
            ) : (
              <Skeleton className="h-24 w-full" />
            )}
          </section>

          <section aria-labelledby="history-title" className="bg-card min-w-0 rounded-2xl border p-4">
            <h2 id="history-title" className="mb-2 flex items-center gap-2 font-bold">
              <History className="size-5" aria-hidden /> Riwayat Latihan
            </h2>
            {history === null ? (
              <Skeleton className="h-24 w-full" />
            ) : history.length === 0 ? (
              <p className="text-muted-foreground text-sm">Belum ada sesi latihan.</p>
            ) : (
              <ul className="space-y-1.5" data-testid="session-history">
                {history.slice(0, HISTORY_LIMIT).map((s) => (
                  <HistoryRow key={s.id} s={s} />
                ))}
              </ul>
            )}
            {history && history.length > HISTORY_LIMIT && (
              <p className="text-muted-foreground mt-2 text-xs">Menampilkan {HISTORY_LIMIT} sesi terakhir dari {history.length}.</p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function Stat({
  icon,
  tone,
  label,
  value,
  percent,
  bar,
  hint,
}: {
  icon: React.ReactNode;
  tone: string;
  label: string;
  value: string | null;
  percent?: number | null;
  bar?: string;
  hint?: string;
}) {
  return (
    <div className="bg-card flex items-center gap-3 rounded-2xl border p-3" title={hint}>
      <span className={cn("grid size-11 shrink-0 place-items-center rounded-xl", tone)} aria-hidden>
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-muted-foreground truncate text-xs sm:text-sm">{label}</p>
        {value === null ? (
          <Skeleton className="mt-1 h-7 w-16" />
        ) : (
          <p className="flex items-baseline justify-between gap-2 text-xl font-bold tabular-nums sm:text-2xl">
            {value}
            {percent !== undefined && percent !== null && <span className="text-sm font-semibold">{percent}%</span>}
          </p>
        )}
        {percent !== undefined && percent !== null && (
          <div className="mt-1 h-1.5 rounded-full bg-black/10 dark:bg-white/15" aria-hidden>
            <div className={cn("h-full rounded-full", bar)} style={{ width: `${Math.min(100, percent)}%` }} />
          </div>
        )}
      </div>
    </div>
  );
}

function Mini({ icon, label, value }: { icon: React.ReactNode; label: string; value: number }) {
  return (
    <div className="flex items-center gap-2 rounded-xl border bg-white/80 p-2.5 dark:bg-white/5">
      <span aria-hidden>{icon}</span>
      <div className="min-w-0">
        <p className="text-muted-foreground truncate text-xs">{label}</p>
        <p className="text-lg leading-tight font-bold tabular-nums">{fmt(value)}</p>
      </div>
    </div>
  );
}

function HistoryRow({ s }: { s: SessionBrief }) {
  const Icon = MODE_ICON[s.mode as Mode] ?? BookOpen;
  const score = s.correct_count !== null && s.total_questions ? pct(s.correct_count, s.total_questions) : null;
  const date = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(
    new Date(s.started_at),
  );
  return (
    <li>
      <Link
        href={`/practice/session/${s.id}`}
        className="focus-visible:ring-ring flex items-center gap-2 rounded-lg bg-white/70 px-2.5 py-2 hover:bg-white focus-visible:ring-2 focus-visible:outline-none dark:bg-white/5 dark:hover:bg-white/10"
      >
        <Icon className="text-muted-foreground size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{s.title}</span>
          <span className="text-muted-foreground block truncate text-xs">
            {MODE_LABEL[s.mode] ?? s.mode} · {date} · {s.answered}/{s.total_questions} soal
          </span>
        </span>
        <Badge variant={s.status === "in_progress" ? "default" : "secondary"} className="shrink-0">
          {STATUS_LABEL[s.status]}
        </Badge>
        {score !== null && <span className="w-11 shrink-0 text-right text-sm font-bold text-[#1f8a4c] tabular-nums dark:text-[#86dba8]">{score}%</span>}
        <ChevronRight className="text-muted-foreground size-4 shrink-0" aria-hidden />
      </Link>
    </li>
  );
}
