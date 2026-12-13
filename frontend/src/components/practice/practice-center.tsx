"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  BarChart3,
  BookOpen,
  Bookmark,
  Check,
  ChevronRight,
  CircleCheck,
  Clock,
  FileCheck2,
  GraduationCap,
  History,
  Layers,
  ListChecks,
  Loader2,
  Play,
  RefreshCw,
  ScrollText,
  Shuffle,
  SlidersHorizontal,
  SquarePen,
  Tag,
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
  practiceCountSchema,
  sessionBriefSchema,
  sessionSchema,
  type Availability,
  type SessionBrief,
} from "@/lib/practice-schemas";
import { bankSummarySchema, type BankSummary } from "@/lib/question-schemas";
import type { Category } from "@/lib/schemas";
import { cn } from "@/lib/utils";

const CATS: Category[] = [
  "kanji",
  "vocabulary",
  "grammar",
  "reading",
  "listening",
];
const LEVELS = [1, 2, 3, 4, 5] as const;
type Mode = (typeof PRACTICE_MODES)[number]["value"];

const MODE_ICON: Record<Mode, typeof BookOpen> = {
  learning: BookOpen,
  exam: GraduationCap,
  review: RefreshCw,
  random: Shuffle,
  bookmark: Bookmark,
};
const MODE_JA: Record<Mode, string> = {
  learning: "学習",
  exam: "試験",
  review: "復習",
  random: "ランダム",
  bookmark: "ブックマーク",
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
  // Tautan dari Study Planner / Analytics: ?mode=review&category=grammar&count=15&level=1
  const qMode = params.get("mode");
  const qCat = params.get("category");
  const qLevel = Number(params.get("level"));
  const [mode, setMode] = useState<Mode>(
    PRACTICE_MODES.some((m) => m.value === qMode)
      ? (qMode as Mode)
      : "learning",
  );
  const [cats, setCats] = useState<Category[]>(
    CATS.includes(qCat as Category) ? [qCat as Category] : [],
  );
  const [level, setLevel] = useState<number | null>(
    qLevel >= 1 && qLevel <= 5 ? qLevel : null,
  );
  const [diff, setDiff] = useState<number[]>([]);
  const [count, setCount] = useState(
    Math.max(1, Math.min(100, Number(params.get("count")) || 10)),
  );
  const [timer, setTimer] = useState<number | "">("");
  const [unverified, setUnverified] = useState(false);
  const [recommend, setRecommend] = useState(false);
  const [avail, setAvail] = useState<Availability | null>(null);
  const [reviewCount, setReviewCount] = useState<number | null>(null);
  const [poolResult, setPoolResult] = useState<{
    key: string;
    n: number | null;
  } | null>(null);
  const [bank, setBank] = useState<BankSummary | null>(null);
  const [history, setHistory] = useState<SessionBrief[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api(
      `/practice/availability?include_unverified_keys=${unverified}`,
      availabilitySchema,
    )
      .then(setAvail)
      .catch(() => setAvail(null));
    // Perlu Review dihitung server dengan aturan yang sama seperti mode Review (tanpa hitung ganda)
    api("/practice/count", practiceCountSchema, {
      method: "POST",
      body: {
        mode: "review",
        count: 1,
        filters: { include_unverified_keys: unverified },
      },
    })
      .then((r) => setReviewCount(r.matching))
      .catch(() => setReviewCount(null));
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

  const filters = {
    categories: cats,
    difficulty: diff,
    level,
    include_unverified_keys: unverified,
  };
  const filterKey = JSON.stringify([
    mode,
    filters,
    { mode, count: 1, filters },
  ]);

  // Jumlah soal yang cocok dihitung server dengan semua filter (mode, kategori, level, kesulitan, kunci AI)
  useEffect(() => {
    const t = setTimeout(() => {
      api("/practice/count", practiceCountSchema, {
        method: "POST",
        body: JSON.parse(filterKey)[2],
      })
        .then((r) => setPoolResult({ key: filterKey, n: r.matching }))
        .catch(() => setPoolResult({ key: filterKey, n: null }));
    }, 200);
    return () => clearTimeout(t);
  }, [filterKey]);
  // Hasil lama dari pilihan sebelumnya tidak dipakai: tampil "menghitung" sampai jawaban terbaru datang
  const pool = poolResult?.key === filterKey ? poolResult.n : null;

  const toggle = <T,>(list: T[], v: T) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

  async function start() {
    setBusy(true);
    try {
      const s = await api("/practice/sessions", sessionSchema, {
        method: "POST",
        body: {
          mode,
          count,
          recommend,
          time_limit_minutes: mode === "exam" && timer ? Number(timer) : null,
          filters,
        },
      });
      router.push(`/practice/session/${s.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal memulai sesi");
      setBusy(false);
    }
  }

  const modeInfo = PRACTICE_MODES.find((m) => m.value === mode)!;
  const summary = [
    modeInfo.label,
    cats.length
      ? cats.map((c) => CATEGORY_LABEL[c].id).join(", ")
      : "semua kategori",
    level ? `N${level}` : "semua level",
    diff.length ? `kesulitan ${[...diff].sort().join("/")}` : null,
    recommend ? "rekomendasi" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="manabi-glass manabi-gion">
      <SceneBackdrop theme="gion" />
      <div className="mx-auto w-full max-w-[1320px]">
        {/* Hero sekitar 30% layar: judul di atas pemandangan Gion */}
        <header className="flex min-h-[200px] items-center pt-2 pb-6 sm:min-h-[230px] lg:min-h-[calc(30vh-40px)]">
          <div className="flex max-w-3xl items-center gap-4 sm:gap-5">
            <span
              className="grid size-14 shrink-0 place-items-center rounded-2xl bg-[#a65349]/90 text-white shadow-[0_8px_18px_rgb(105_59_48/0.15)] sm:size-16"
              aria-hidden
            >
              <SquarePen className="size-7 sm:size-8" />
            </span>
            <div className="min-w-0 rounded-2xl bg-[rgb(255_249_242/0.58)] px-4 py-3 shadow-[0_6px_24px_rgb(95_64_46/0.06)] backdrop-blur-[3px] sm:px-5 dark:bg-[rgb(26_18_15/0.6)]">
              <h1 className="font-serif-jp text-3xl leading-tight font-bold text-[#55372f] sm:text-4xl lg:text-[2.6rem] dark:text-[#f3e3da]">
                Practice Center
              </h1>
              <p
                lang="ja"
                data-testid="practice-title-ja"
                className="font-serif-jp mt-0.5 flex items-center gap-3 text-lg tracking-[0.12em] text-[#70463c] sm:text-2xl dark:text-[#e3c2b7]"
              >
                <span
                  className="hidden h-px w-8 bg-current opacity-50 sm:block"
                  aria-hidden
                />
                練習センター
                <span
                  className="hidden h-px w-8 bg-current opacity-50 sm:block"
                  aria-hidden
                />
              </p>
              <p className="mt-2 text-sm text-[#493b35] dark:text-[#d8ccc4]">
                Latihan dari bank soalmu sendiri. Hanya soal yang punya kunci
                jawaban yang bisa dinilai.
              </p>
            </div>
          </div>
        </header>

        {avail && avail.total === 0 && (
          <Alert className="bg-card mb-4">
            <AlertTitle>Belum ada soal yang bisa dinilai</AlertTitle>
            <AlertDescription>
              Tambahkan soal di{" "}
              <Link href="/questions" className="underline">
                Question Bank
              </Link>{" "}
              atau impor dokumen. Soal tanpa kunci dari sumber hanya ikut bila
              kamu menyalakan opsi kunci saran AI di bawah.
            </AlertDescription>
          </Alert>
        )}

        {/* Area konfigurasi latihan (sekitar 70%) */}
        <section
          aria-labelledby="mode-title"
          className="bg-card rounded-3xl border p-4 sm:p-6"
        >
          <SectionTitle
            id="mode-title"
            icon={<ListChecks className="size-5" />}
            ja="練習モード"
          >
            Mode Latihan
          </SectionTitle>
          <div
            className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5 lg:gap-3.5"
            role="radiogroup"
            aria-label="Mode latihan"
          >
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
                    "gion-soft focus-visible:ring-ring flex flex-col justify-start rounded-2xl p-3 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none sm:p-3.5",
                    on
                      ? "border-2"
                      : "hover:bg-white/90 dark:hover:bg-white/10",
                  )}
                >
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-bold">
                    <Icon
                      className={cn(
                        "size-5 shrink-0",
                        on
                          ? "text-[#a34c42] dark:text-[#e7b2a8]"
                          : "text-[#8c6f63] dark:text-[#c9b3a8]",
                      )}
                      aria-hidden
                    />
                    {m.label}
                    <span
                      lang="ja"
                      className="text-muted-foreground text-xs font-medium"
                    >
                      {MODE_JA[m.value]}
                    </span>
                  </span>
                  <span className="text-muted-foreground mt-1.5 block text-xs leading-snug">
                    {m.desc}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="my-5 h-px bg-[var(--border)]" aria-hidden />

          <SectionTitle icon={<Tag className="size-5" />} ja="問題カテゴリ">
            Kategori Soal
          </SectionTitle>
          <div
            className="flex flex-wrap gap-2 lg:grid lg:grid-cols-5 lg:gap-3"
            aria-label="Kategori soal"
            role="group"
          >
            {CATS.map((c) => {
              const on = cats.includes(c);
              return (
                <button
                  key={c}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setCats(toggle(cats, c))}
                  className="gion-soft focus-visible:ring-ring inline-flex min-w-0 items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
                >
                  <span
                    className={cn(
                      "grid size-4.5 shrink-0 place-items-center rounded-[5px] border",
                      on
                        ? "bg-primary border-primary text-primary-foreground"
                        : "border-[#c4b3a8]",
                    )}
                    aria-hidden
                  >
                    {on && <Check className="size-3.5" strokeWidth={3} />}
                  </span>
                  <span className="truncate">{CATEGORY_LABEL[c].id}</span>
                  <span
                    lang="ja"
                    className="text-muted-foreground whitespace-nowrap"
                  >
                    {CATEGORY_LABEL[c].ja}
                  </span>
                  {avail && (
                    <span className="text-muted-foreground ml-auto text-xs tabular-nums">
                      ({avail.by_category[c] ?? 0})
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <p className="text-muted-foreground mt-1.5 text-xs">
            Tidak memilih kategori berarti semua kategori ikut. Filter juga
            berlaku di mode Review dan Bookmark.
          </p>

          <div className="mt-6 grid gap-5 md:grid-cols-2 lg:grid-cols-[1fr_1.15fr_1fr] lg:gap-7">
            <div className="space-y-2">
              <Label
                htmlFor="level"
                className="gion-heading flex items-center gap-2 text-[15px] font-bold"
              >
                <BarChart3 className="size-4.5" aria-hidden /> Level JLPT
              </Label>
              <NativeSelect
                id="level"
                aria-describedby="level-note"
                className="w-full"
                value={level ?? ""}
                onChange={(e) =>
                  setLevel(e.target.value ? Number(e.target.value) : null)
                }
              >
                <option value="">
                  Semua Level{avail ? ` (${fmt(avail.total)})` : ""}
                </option>
                {LEVELS.map((l) => (
                  <option key={l} value={l}>
                    N{l}
                    {avail
                      ? ` (${fmt(avail.by_level[String(l)] ?? 0)} soal)`
                      : ""}
                  </option>
                ))}
              </NativeSelect>
              <p id="level-note" className="text-muted-foreground text-xs">
                Level diambil dari level folder di{" "}
                <Link
                  href="/questions"
                  className="underline underline-offset-2"
                >
                  Question Bank
                </Link>
                .
                {avail && avail.unleveled > 0
                  ? ` ${fmt(avail.unleveled)} soal di folder tanpa level hanya ikut saat Semua Level.`
                  : ""}
              </p>
            </div>
            <fieldset className="space-y-2">
              <legend className="gion-heading mb-2 flex items-center gap-2 text-[15px] font-bold">
                <SlidersHorizontal className="size-4.5" aria-hidden /> Tingkat
                Kesulitan
                <span
                  lang="ja"
                  className="text-muted-foreground text-xs font-medium"
                >
                  難易度
                </span>
              </legend>
              <div className="grid grid-cols-5 gap-2">
                {[1, 2, 3, 4, 5].map((d) => (
                  <Button
                    key={d}
                    type="button"
                    variant={diff.includes(d) ? "default" : "outline"}
                    aria-pressed={diff.includes(d)}
                    aria-label={`Kesulitan ${d}`}
                    onClick={() => setDiff(toggle(diff, d))}
                    className="h-9 rounded-xl font-bold"
                  >
                    {d}
                  </Button>
                ))}
              </div>
              <p className="text-muted-foreground text-xs">
                Bisa pilih lebih dari satu. Kosong berarti semua.
              </p>
            </fieldset>
            <div
              className={cn(
                "grid content-start gap-3",
                mode === "exam" && "grid-cols-2 md:col-span-2 lg:col-span-1",
              )}
            >
              <div className="space-y-2">
                <Label
                  htmlFor="count"
                  className="gion-heading flex items-center gap-2 text-[15px] font-bold"
                >
                  <ScrollText className="size-4.5" aria-hidden /> Jumlah Soal
                  <span
                    lang="ja"
                    className="text-muted-foreground text-xs font-medium"
                  >
                    問題数
                  </span>
                </Label>
                <Input
                  id="count"
                  type="number"
                  min={1}
                  max={100}
                  value={count}
                  onChange={(e) =>
                    setCount(
                      Math.max(1, Math.min(100, Number(e.target.value) || 1)),
                    )
                  }
                />
              </div>
              {mode === "exam" && (
                <div className="space-y-2">
                  <Label
                    htmlFor="timer"
                    className="gion-heading flex items-center gap-2 text-[15px] font-bold"
                  >
                    <Clock className="size-4.5" aria-hidden /> Batas waktu
                  </Label>
                  <Input
                    id="timer"
                    type="number"
                    min={1}
                    max={240}
                    value={timer}
                    placeholder="Menit, kosong = tanpa batas"
                    onChange={(e) =>
                      setTimer(
                        e.target.value
                          ? Math.max(1, Math.min(240, Number(e.target.value)))
                          : "",
                      )
                    }
                  />
                </div>
              )}
            </div>
          </div>

          <div className="mt-6 grid gap-3 md:grid-cols-2">
            <AiOption
              id="unverified"
              checked={unverified}
              onChange={setUnverified}
              title="Ikutkan soal dengan kunci saran AI"
              tag="AI Suggested Answer"
            >
              Kunci jenis ini belum diverifikasi dan bisa salah. Hasil
              penilaiannya ditandai &quot;AI Suggested Answer (Requires
              Verification)&quot;.
              {avail
                ? ` Saat ini ada ${fmt(avail.unverified_keys)} soal seperti ini.`
                : ""}
            </AiOption>
            <AiOption
              id="ai-pick"
              checked={recommend}
              onChange={setRecommend}
              title="Gunakan AI untuk memilih soal (Rekomendasi)"
              tag="Adaptif"
            >
              Soal diurutkan dari riwayatmu: yang terakhir salah, jatuh tempo
              SRS, belum pernah dikerjakan, lalu kategori dengan akurasi
              terendah. Pemilihan berbasis aturan, tidak memanggil model bahasa.
            </AiOption>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <div className="min-w-0 text-sm" aria-live="polite">
              <p className="flex items-center gap-2 font-medium">
                <FileCheck2
                  className="text-primary size-4 shrink-0"
                  aria-hidden
                />
                <span data-testid="practice-pool">
                  {pool === null
                    ? "Menghitung soal yang cocok..."
                    : pool === 0
                      ? "Tidak ada soal yang cocok dengan pilihanmu."
                      : `${fmt(pool)} soal cocok${pool < count ? `, sesi akan berisi ${fmt(pool)} soal` : `, ${count} soal akan disiapkan`}.`}
                </span>
              </p>
              <p className="text-muted-foreground mt-0.5 truncate pl-6 text-xs">
                {summary}
              </p>
            </div>
            <Button
              size="lg"
              onClick={start}
              disabled={busy || pool === 0}
              className="gion-primary rounded-xl px-6 font-bold"
            >
              {busy ? <Loader2 className="animate-spin" /> : <Play />} Mulai
              latihan
            </Button>
          </div>
        </section>

        {/* Empat statistik di bagian paling bawah area konfigurasi */}
        <section
          aria-label="Statistik latihan"
          className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4"
        >
          <Stat
            icon={<Layers className="size-6" />}
            tone="bg-[#eceaf6] text-[#6a6aa8]"
            label="Total Soal"
            hint="Soal yang bisa dinilai"
            value={avail ? fmt(avail.total) : null}
          />
          <Stat
            icon={<CircleCheck className="size-6" />}
            tone="bg-[#e7f0e0] text-[#4e8257]"
            label="Sudah Dikerjakan"
            hint="Soal Question Bank yang pernah kamu jawab"
            value={bank ? fmt(bank.answered_questions) : null}
            percent={
              bank ? pct(bank.answered_questions, bank.total_questions) : null
            }
            bar="bg-[#6d9b6f]"
          />
          <Stat
            icon={<Clock className="size-6" />}
            tone="bg-[#f8ecd8] text-[#b67a35]"
            label="Perlu Review"
            hint="Jatuh tempo SRS atau terakhir salah"
            value={reviewCount !== null ? fmt(reviewCount) : null}
            percent={
              avail && reviewCount !== null
                ? pct(reviewCount, avail.total)
                : null
            }
            bar="bg-[#c9904d]"
          />
          <Stat
            icon={<Bookmark className="size-6" />}
            tone="bg-[#f6e2dc] text-[#a65349]"
            label="Bookmark"
            value={avail ? fmt(avail.bookmarked) : null}
          />
        </section>

        <section
          aria-labelledby="history-title"
          className="bg-card mt-4 min-w-0 rounded-3xl border p-4 sm:p-5"
        >
          <h2
            id="history-title"
            className="gion-heading mb-2 flex items-center gap-2 font-bold"
          >
            <History className="size-5" aria-hidden /> Riwayat Latihan
            <span
              lang="ja"
              className="text-muted-foreground text-xs font-medium"
            >
              練習履歴
            </span>
          </h2>
          {history === null ? (
            <Skeleton className="h-24 w-full" />
          ) : history.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              Belum ada sesi latihan.
            </p>
          ) : (
            <ul
              className="grid gap-1.5 lg:grid-cols-3 lg:gap-2.5"
              data-testid="session-history"
            >
              {history.slice(0, HISTORY_LIMIT).map((s) => (
                <HistoryRow key={s.id} s={s} />
              ))}
            </ul>
          )}
          {history && history.length > HISTORY_LIMIT && (
            <p className="text-muted-foreground mt-2 text-xs">
              Menampilkan {HISTORY_LIMIT} sesi terakhir dari {history.length}.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

function SectionTitle({
  id,
  icon,
  ja,
  children,
}: {
  id?: string;
  icon: React.ReactNode;
  ja: string;
  children: React.ReactNode;
}) {
  return (
    <h2
      id={id}
      className="gion-heading mb-3 flex items-center gap-2 text-lg font-bold sm:text-xl"
    >
      <span aria-hidden>{icon}</span>
      {children}
      <span
        lang="ja"
        className="text-muted-foreground text-xs font-medium sm:text-sm"
      >
        ({ja})
      </span>
    </h2>
  );
}

function AiOption({
  id,
  checked,
  onChange,
  title,
  tag,
  children,
}: {
  id: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  title: string;
  tag: string;
  children: React.ReactNode;
}) {
  return (
    <div className="gion-soft flex items-start gap-3 rounded-2xl p-3.5">
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onChange}
        aria-describedby={`${id}-note`}
        className="mt-0.5"
      />
      <div className="min-w-0">
        <Label
          htmlFor={id}
          className="flex flex-wrap items-center gap-2 leading-snug font-bold"
        >
          {title}
          <Badge
            variant="outline"
            className="border-[#d9b9ad] text-[10px] font-semibold text-[#87443c] dark:text-[#f0c2ba]"
          >
            {tag}
          </Badge>
        </Label>
        <p
          id={`${id}-note`}
          className="text-muted-foreground mt-1 text-xs leading-relaxed"
        >
          {children}
        </p>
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
    <div
      className="bg-card flex items-center gap-3 rounded-2xl border p-3 sm:p-4"
      title={hint}
    >
      <span
        className={cn(
          "grid size-11 shrink-0 place-items-center rounded-full sm:size-12 dark:opacity-85",
          tone,
        )}
        aria-hidden
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-muted-foreground truncate text-xs sm:text-sm">
          {label}
        </p>
        {value === null ? (
          <Skeleton className="mt-1 h-7 w-16" />
        ) : (
          <p className="flex items-baseline justify-between gap-2 text-xl font-bold tabular-nums sm:text-2xl">
            {value}
            {percent !== undefined && percent !== null && (
              <span className="text-sm font-semibold">{percent}%</span>
            )}
          </p>
        )}
        {percent !== undefined && percent !== null && (
          <div
            className="mt-1 h-1.5 rounded-full bg-[#e6ddd5] dark:bg-white/15"
            aria-hidden
          >
            <div
              className={cn("h-full rounded-full", bar)}
              style={{ width: `${Math.min(100, percent)}%` }}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function HistoryRow({ s }: { s: SessionBrief }) {
  const Icon = MODE_ICON[s.mode as Mode] ?? BookOpen;
  const score =
    s.correct_count !== null && s.total_questions
      ? pct(s.correct_count, s.total_questions)
      : null;
  const date = new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(s.started_at));
  return (
    <li className="min-w-0">
      <Link
        href={`/practice/session/${s.id}`}
        className="gion-soft focus-visible:ring-ring flex items-center gap-2 rounded-xl px-2.5 py-2 hover:bg-white focus-visible:ring-2 focus-visible:outline-none dark:hover:bg-white/10"
      >
        <Icon className="text-muted-foreground size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">
            {s.title}
          </span>
          <span className="text-muted-foreground block truncate text-xs">
            {MODE_LABEL[s.mode] ?? s.mode} · {date} · {s.answered}/
            {s.total_questions} soal
          </span>
        </span>
        <Badge
          variant={s.status === "in_progress" ? "default" : "secondary"}
          className="shrink-0"
        >
          {STATUS_LABEL[s.status]}
        </Badge>
        {score !== null && (
          <span className="w-10 shrink-0 text-right text-sm font-bold text-[#4e8257] tabular-nums dark:text-[#a3d0a5]">
            {score}%
          </span>
        )}
        <ChevronRight
          className="text-muted-foreground size-4 shrink-0"
          aria-hidden
        />
      </Link>
    </li>
  );
}
