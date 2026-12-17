"use client";

import { localizeTitle } from "@/lib/i18n/server-text";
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
  Headphones,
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
  TriangleAlert,
} from "lucide-react";
import { BrushLine } from "@/components/cards/vk-dashboard";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { I18nProvider, INTL_LOCALE, useI18n, type I18nKey, type TVars } from "@/lib/i18n/auth-i18n";
import { CATEGORY_LABEL } from "@/lib/labels";
import { LearningMaterials } from "@/components/practice/learning-materials";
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

// Urutan Learning Center / Exam Center: Kosakata, Kanji, Tata Bahasa, Membaca, lalu Choukai (Listening)
const CATS: Category[] = ["vocabulary", "kanji", "grammar", "reading", "listening"];
const LEVELS = [1, 2, 3, 4, 5] as const;
const DIFFS = [1, 2, 3, 4, 5] as const;
/** Batas jumlah soal per sesi dari API (PracticeCreate.count le=100). */
const MAX_COUNT = 100;
const HISTORY_LIMIT = 3;
type Mode = (typeof PRACTICE_MODES)[number]["value"];
type Tf = (key: I18nKey, vars?: TVars) => string;

const LEARNING_ORDER = ["learning", "random", "review", "bookmark"] as const;
const MODE_ICON: Record<Mode, typeof BookOpen> = {
  learning: BookOpen,
  exam: GraduationCap,
  review: RefreshCw,
  random: Shuffle,
  bookmark: Bookmark,
};

const k = (s: string) => s as I18nKey;
const PILL =
  "bg-card/90 text-primary hover:bg-card inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-sm font-medium shadow-sm";
const pct = (a: number, b: number) => (b ? Math.round((a * 100) / b) : 0);

/**
 * Practice Center (tema festival Gion tepi sungai).
 * Semua angka dari API yang sudah ada: /practice/availability, /practice/count, /practice/sessions,
 * /questions/bank-summary. Sesi dibuat lewat POST /practice/sessions seperti sebelumnya.
 */
export type PracticeVariant = "learning" | "exam";

/**
 * Satu komponen untuk dua menu:
 * - "learning" (Learning Center, dulu Practice Center, /practice): mode Belajar, Review, Acak, Bookmark.
 * - "exam" (Exam Center, /exam): mode Ujian saja, dengan timer, level JLPT, kategori, dan jumlah soal.
 * Engine sesi, API, dan halaman sesi (/practice/session/[id]) tetap sama untuk keduanya.
 */
export function PracticeCenter({ variant = "learning" }: { variant?: PracticeVariant }) {
  return (
    <I18nProvider>
      <PracticeCenterInner variant={variant} />
    </I18nProvider>
  );
}

function PracticeCenterInner({ variant }: { variant: PracticeVariant }) {
  const isExam = variant === "exam";
  // Learning Center: urutan Study, Random, Review, Bookmarks (permintaan user). Exam Center: mode Ujian saja.
  const modes = isExam
    ? PRACTICE_MODES.filter((m) => m.value === "exam")
    : LEARNING_ORDER.map((v) => PRACTICE_MODES.find((m) => m.value === v)!);
  const { t, locale } = useI18n();
  const nf = new Intl.NumberFormat(INTL_LOCALE[locale]);
  const fmt = (n: number) => nf.format(n);
  const router = useRouter();
  const params = useSearchParams();
  // Tautan dari Study Planner / Analytics: ?mode=review&category=grammar&count=15&level=1
  const qMode = params.get("mode");
  const qCat = params.get("category");
  const qLevel = Number(params.get("level"));
  const [mode, setMode] = useState<Mode>(
    isExam ? "exam" : modes.some((m) => m.value === qMode) ? (qMode as Mode) : "learning",
  );
  const [cats, setCats] = useState<Category[]>(CATS.includes(qCat as Category) ? [qCat as Category] : []);
  const [level, setLevel] = useState<number | null>(qLevel >= 1 && qLevel <= 5 ? qLevel : null);
  const [diff, setDiff] = useState<number[]>([]);
  const [count, setCount] = useState(Math.max(1, Math.min(MAX_COUNT, Number(params.get("count")) || 10)));
  const [timer, setTimer] = useState<number | "">("");
  const [unverified, setUnverified] = useState(false);
  const [recommend, setRecommend] = useState(false);
  const [avail, setAvail] = useState<Availability | null>(null);
  const [availError, setAvailError] = useState(false);
  const [reviewCount, setReviewCount] = useState<number | null>(null);
  const [poolResult, setPoolResult] = useState<{ key: string; n: number | null } | null>(null);
  const [bank, setBank] = useState<BankSummary | null>(null);
  const [history, setHistory] = useState<SessionBrief[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    api(`/practice/availability?include_unverified_keys=${unverified}`, availabilitySchema)
      .then((r) => {
        setAvail(r);
        setAvailError(false);
      })
      .catch(() => {
        setAvail(null);
        setAvailError(true);
      });
    // Perlu Review dihitung server dengan aturan yang sama seperti mode Review (tanpa hitung ganda)
    api("/practice/count", practiceCountSchema, {
      method: "POST",
      body: { mode: "review", count: 1, filters: { include_unverified_keys: unverified } },
    })
      .then((r) => setReviewCount(r.matching))
      .catch(() => setReviewCount(null));
  }, [unverified, reloadKey]);

  useEffect(() => {
    api("/practice/sessions?limit=20", sessionBriefSchema.array())
      .then((r) => setHistory(r.filter((s) => s.mode !== "mock" && (s.mode === "exam") === isExam)))
      .catch(() => setHistory([]));
    // Progres "Sudah Dikerjakan" memakai ringkasan Question Bank yang sama
    api("/questions/bank-summary", bankSummarySchema)
      .then(setBank)
      .catch(() => setBank(null));
  }, [reloadKey, isExam]);

  const filters = { categories: cats, difficulty: diff, level, include_unverified_keys: unverified };
  const filterKey = JSON.stringify([mode, filters, { mode, count: 1, filters }, reloadKey]);

  // Jumlah soal yang cocok dihitung server dengan semua filter (mode, kategori, level, kesulitan, kunci AI)
  useEffect(() => {
    const timeout = setTimeout(() => {
      api("/practice/count", practiceCountSchema, { method: "POST", body: JSON.parse(filterKey)[2] })
        .then((r) => setPoolResult({ key: filterKey, n: r.matching }))
        .catch(() => setPoolResult({ key: filterKey, n: -1 }));
    }, 200);
    return () => clearTimeout(timeout);
  }, [filterKey]);
  // Hasil lama dari pilihan sebelumnya tidak dipakai: tampil "menghitung" sampai jawaban terbaru datang
  const poolRaw = poolResult?.key === filterKey ? poolResult.n : null;
  const poolFailed = poolRaw === -1;
  const pool = poolFailed ? null : poolRaw;
  const maxCount = pool ? Math.min(MAX_COUNT, pool) : MAX_COUNT;

  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  async function start() {
    if (busy) return;
    if (!pool) {
      toast.error(t("practice.poolNone"));
      return;
    }
    setBusy(true);
    let navigating = false;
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
      navigating = true;
      router.push(`/practice/session/${s.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("practice.startError"));
    } finally {
      // Tombol hanya tetap sibuk selama pindah ke halaman sesi; gagal, kosong, atau error selalu melepasnya
      if (!navigating) setBusy(false);
      else setTimeout(() => setBusy(false), 8000);
    }
  }

  const listeningOnly = cats.length > 0 && cats.every((c) => c === "listening");
  const listeningHint =
    pool === 0 && (listeningOnly || cats.includes("listening")) && avail
      ? avail.choukai_unpublished > 0
        ? t("practice.listeningUnpublished", { n: fmt(avail.choukai_unpublished) })
        : avail.listening_without_key > 0
          ? t("practice.listeningNoKey", { n: fmt(avail.listening_without_key) })
          : t("practice.listeningNone")
      : null;

  const catLabel = (c: Category) => t(k(`practice.cat_${c}`));
  const summary = [
    t(k(`practice.mode_${mode}`)),
    cats.length ? cats.map(catLabel).join(", ") : t("practice.allCats"),
    level ? `N${level}` : t("practice.allLevels"),
    diff.length ? t("practice.diffSummary", { list: [...diff].sort().join("/") }) : null,
    recommend ? t("practice.recommendSummary") : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const poolText =
    poolFailed
      ? t("practice.poolError")
      : pool === null
        ? t("practice.poolLoading")
        : pool === 0
          ? t("practice.poolNone")
          : pool < count
            ? t("practice.poolLess", { n: fmt(pool) })
            : t("practice.poolReady", { n: fmt(pool), count: fmt(count) });

  return (
    <div className="manabi-glass manabi-omatsuri manabi-practice relative" data-testid="practice-page">
      <SceneBackdrop theme="gion-festival" />

      {/* 40% atas: pemandangan festival, judul duduk di dasarnya */}
      <header className="manabi-practice-hero pb-5">
        <div className="pc-hero-glow w-fit max-w-full min-w-0">
          <div className="flex items-center gap-4">
            <span aria-hidden className="vk-red grid size-16 shrink-0 place-items-center rounded-2xl text-white sm:size-[72px]">
              <SquarePen className="size-8 sm:size-9" strokeWidth={1.8} />
            </span>
            <div className="min-w-0">
              <h1 className="font-serif text-3xl leading-tight font-semibold text-[var(--pc-title)] sm:text-[44px]">
                {t(isExam ? "practice.examTitle" : "practice.title")}
              </h1>
              <p lang="ja" data-testid="practice-title-ja" className="flex items-center gap-3 text-[var(--pc-accent)]">
                <span className="font-serif-jp text-lg font-semibold tracking-[0.12em] whitespace-nowrap sm:text-xl">
                  {t(isExam ? "practice.examTitleJa" : "practice.titleJa")}
                </span>
                <BrushLine className="h-3 w-20 shrink-0 sm:w-40" />
              </p>
            </div>
          </div>
          {/* Learning Center tanpa subtitle (sesuai desain baru). Exam Center tetap punya subtitle. */}
          {isExam && <p className="mt-2.5 max-w-md text-sm font-medium text-[var(--pc-text)] sm:text-[15px]">{t("practice.examSubtitle")}</p>}
          {/* Choukai Studio dan flashcard Kosakata & Kanji sekarang diakses dari Learning Center */}
          <nav aria-label={t("practice.toolsTitle")} className="mt-3 flex flex-wrap items-center gap-2" data-testid="learning-tools">
            <Link href="/practice/choukai" data-testid="choukai-entry" className={PILL}>
              <Headphones className="size-4" /> {isExam ? t("choukai.entry") : t("practice.toolChoukaiStudio")}
            </Link>
            {isExam ? (
              <Link href="/practice" data-testid="to-learning-center" className={PILL}>
                <BookOpen className="size-4" /> {t("practice.toLearningCenter")}
              </Link>
            ) : (
              <>
                <Link href="/cards" data-testid="cards-entry" className={PILL}>
                  <Layers className="size-4" /> {t("practice.toolCards")}
                </Link>
                <Link href="/exam" data-testid="to-exam-center" className={PILL}>
                  <GraduationCap className="size-4" /> {t("nav.item.exam")}
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>

      {availError && (
        <Alert variant="destructive" className="mb-4 bg-white/90 dark:bg-black/40" role="alert">
          <TriangleAlert />
          <AlertTitle>{t("practice.loadError")}</AlertTitle>
          <AlertDescription>
            <button type="button" className="font-semibold underline underline-offset-2" onClick={() => setReloadKey((x) => x + 1)}>
              {t("practice.retry")}
            </button>
          </AlertDescription>
        </Alert>
      )}

      {avail && avail.total === 0 && (
        <Alert className="mb-4 bg-white/90 dark:bg-black/40" data-testid="practice-empty">
          <AlertTitle>{t("practice.emptyTitle")}</AlertTitle>
          <AlertDescription>
            <span>
              {t("practice.emptyBefore")}{" "}
              <Link href="/questions" className="underline">
                Question Bank
              </Link>{" "}
              {t("practice.emptyAfter")}
            </span>
          </AlertDescription>
        </Alert>
      )}

      {/* 60% bawah: semua kontrol latihan */}
      <section aria-labelledby={isExam ? undefined : "mode-title"} aria-label={isExam ? t("practice.examTitle") : undefined} className="pc-controls">
        {/* Exam Center hanya punya mode Ujian, jadi pilihan mode disembunyikan */}
        {!isExam && (
          <>
            <SectionTitle id="mode-title" icon={<ListChecks className="size-6" />} ja={t("practice.modeTitleJa")}>
              {t("practice.modeTitle")}
            </SectionTitle>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 lg:gap-3.5" role="radiogroup" aria-label={t("practice.modeTitle")}>
              {modes.map((m) => {
                const Icon = MODE_ICON[m.value];
                const on = mode === m.value;
                return (
                  <button
                    key={m.value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setMode(m.value)}
                    className="pc-tile flex flex-col justify-start p-3 text-left sm:px-4 sm:py-3.5"
                  >
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[17px] font-bold text-[var(--pc-title)]">
                      <Icon className={cn("size-5 shrink-0", on ? "text-[var(--pc-accent)]" : "text-[var(--pc-accent)]/75")} aria-hidden />
                      {t(k(`practice.mode_${m.value}`))}
                    </span>
                    <span className="mt-1.5 block text-[13px] leading-snug text-[var(--pc-text)]">{t(k(`practice.modeDesc_${m.value}`))}</span>
                  </button>
                );
              })}
            </div>

            <div className="pc-divider" aria-hidden />
          </>
        )}

        {/* Learning Center: kotak kategori diganti dropdown "Learning Category" di Learning Materials */}
        {isExam && (
        <>
        <SectionTitle icon={<Tag className="size-6" />} ja={t("practice.catTitleJa")}>
          {t("practice.catTitle")}
        </SectionTitle>
        <div className="flex flex-wrap gap-2 lg:grid lg:grid-cols-5 lg:gap-3" aria-label={t("practice.catTitle")} role="group">
          {CATS.map((c) => {
            const on = cats.includes(c);
            return (
              <button
                key={c}
                type="button"
                aria-pressed={on}
                onClick={() => setCats(toggle(cats, c))}
                className="pc-tile pc-chip inline-flex h-11 min-w-0 items-center gap-2 rounded-full! px-3.5 text-sm font-medium lg:h-12"
              >
                <span
                  className={cn(
                    "grid size-5 shrink-0 place-items-center rounded-[5px] border",
                    on ? "vk-red border-transparent text-white" : "border-[var(--pc-check-border)] bg-white dark:bg-white/10",
                  )}
                  aria-hidden
                >
                  {on && <Check className="size-3.5" strokeWidth={3} />}
                </span>
                <span className="truncate font-bold text-[var(--pc-title)]">{catLabel(c)}</span>
                {locale !== "ja" && (
                  <span lang="ja" className="whitespace-nowrap text-[var(--pc-muted)]">
                    {CATEGORY_LABEL[c].ja}
                  </span>
                )}
                {avail && <span className="ml-auto pl-1 text-xs text-[var(--pc-muted)] tabular-nums">({fmt(avail.by_category[c] ?? 0)})</span>}
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-[var(--pc-muted)]">{t("practice.catNote")}</p>
        </>
        )}

        <div
          className={cn(
            "mt-5 grid gap-5 lg:gap-8",
            isExam ? "md:grid-cols-2 lg:grid-cols-[1fr_1.1fr_1fr]" : "lg:grid-cols-[minmax(0,1fr)_minmax(0,2.1fr)]",
          )}
        >
          {/* Learning Center: kolom kiri Level + Jumlah Soal, kolom kanan Learning Materials (pengganti Difficulty) */}
          <div className={cn(isExam ? "contents" : "grid content-start gap-5")}>
          <div className="space-y-2">
            <Label htmlFor="level" className="pc-heading flex items-center gap-2 text-lg font-bold">
              <BarChart3 className="size-5" aria-hidden /> {t("practice.levelTitle")}
            </Label>
            <NativeSelect
              id="level"
              aria-describedby="level-note"
              className="w-full"
              value={level ?? ""}
              onChange={(e) => setLevel(e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">
                {t("practice.levelAll")}
                {avail ? ` (${fmt(avail.total)})` : ""}
              </option>
              {LEVELS.map((l) =>
                avail ? (
                  <option key={l} value={l}>
                    {t("practice.levelOption", { n: l, count: fmt(avail.by_level[String(l)] ?? 0) })}
                  </option>
                ) : (
                  <option key={l} value={l}>
                    N{l}
                  </option>
                ),
              )}
            </NativeSelect>
            <p id="level-note" className="text-xs leading-relaxed text-[var(--pc-muted)]">
              {t("practice.levelNoteBefore")}{" "}
              <Link href="/questions" className="underline underline-offset-2">
                Question Bank
              </Link>
              {t("practice.levelNoteAfter")}
              {avail && avail.unleveled > 0 ? ` ${t("practice.levelUnleveled", { n: fmt(avail.unleveled) })}` : ""}
            </p>
          </div>

          {isExam && (
          <fieldset className="space-y-2">
            <legend className="pc-heading mb-2 flex items-center gap-2 text-lg font-bold">
              <SlidersHorizontal className="size-5" aria-hidden /> {t("practice.diffTitle")}
              {t("practice.diffTitleJa") && (
                <span lang="ja" className="text-xs font-medium text-[var(--pc-muted)]">
                  {t("practice.diffTitleJa")}
                </span>
              )}
            </legend>
            <div className="grid grid-cols-5 gap-2">
              {DIFFS.map((d) => {
                const on = diff.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    aria-label={t("practice.diffAria", { n: d })}
                    onClick={() => setDiff(toggle(diff, d))}
                    className={cn(
                      "h-10 rounded-full border text-[15px] font-bold transition-colors focus-visible:ring-2 focus-visible:ring-[var(--pc-accent)]/40 focus-visible:outline-none",
                      on
                        ? "vk-red border-transparent text-white"
                        : "border-[var(--pc-card-border)] bg-white/90 text-[var(--pc-title)] hover:bg-white dark:bg-white/10 dark:hover:bg-white/15",
                    )}
                  >
                    {d}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-[var(--pc-muted)]">{t("practice.diffNote")}</p>
          </fieldset>
          )}

          <div className={cn("grid content-start gap-3", mode === "exam" && "sm:grid-cols-2 md:col-span-2 lg:col-span-1 lg:grid-cols-1")}>
            <div className="space-y-2">
              <Label htmlFor="count" className="pc-heading flex items-center gap-2 text-lg font-bold">
                <ScrollText className="size-5" aria-hidden /> {t("practice.countTitle")}
                {t("practice.countTitleJa") && (
                  <span lang="ja" className="text-xs font-medium text-[var(--pc-muted)]">
                    {t("practice.countTitleJa")}
                  </span>
                )}
              </Label>
              <Input
                id="count"
                type="number"
                inputMode="numeric"
                min={1}
                max={maxCount}
                value={count}
                aria-describedby="count-note"
                onChange={(e) => setCount(Math.max(1, Math.min(MAX_COUNT, Number(e.target.value) || 1)))}
              />
              <p id="count-note" className={cn("text-xs", pool !== null && pool > 0 && pool < count ? "font-medium text-[var(--pc-accent)]" : "text-[var(--pc-muted)]")}>
                {pool !== null && pool > 0 && pool < count
                  ? t("practice.countOver", { n: fmt(pool) })
                  : t("practice.countHint", { max: fmt(maxCount) })}
              </p>
            </div>
            {mode === "exam" && (
              <div className="space-y-2">
                <Label htmlFor="timer" className="pc-heading flex items-center gap-2 text-lg font-bold">
                  <Clock className="size-5" aria-hidden /> {t("practice.timerLabel")}
                </Label>
                <Input
                  id="timer"
                  type="number"
                  min={1}
                  max={240}
                  value={timer}
                  placeholder={t("practice.timerPlaceholder")}
                  onChange={(e) => setTimer(e.target.value ? Math.max(1, Math.min(240, Number(e.target.value))) : "")}
                />
              </div>
            )}
          </div>
          </div>
          {!isExam && (
            <LearningMaterials
              level={level}
              onLevel={setLevel}
              category={cats[0] ?? null}
              onCategory={(c) => setCats(c ? [c] : [])}
              includeUnverified={unverified}
              practice={{ ready: !!pool && !busy, busy, start: () => void start() }}
            />
          )}
        </div>

        <div className={cn("mt-5 grid items-center gap-3 lg:gap-4", isExam ? "lg:grid-cols-[1fr_1.12fr_auto]" : "lg:grid-cols-2")}>
          <AiOption id="unverified" checked={unverified} onChange={setUnverified} title={t("practice.aiKeyTitle")} tag={t("practice.aiKeyTag")}>
            {t("practice.aiKeyNote")}
            {avail ? ` ${t("practice.aiKeyCount", { n: fmt(avail.unverified_keys) })}` : ""}
          </AiOption>
          <AiOption id="ai-pick" checked={recommend} onChange={setRecommend} title={t("practice.adaptTitle")} tag={t("practice.adaptTag")}>
            {t("practice.adaptNote")}
          </AiOption>
          {/* Learning Center memakai satu tombol Start Learning di panel Learning Materials */}
          {isExam && (
          <button
            type="button"
            onClick={start}
            disabled={busy || !pool}
            className="vk-red inline-flex h-13 items-center justify-center gap-2.5 rounded-full px-9 text-lg font-bold text-white shadow-[0_10px_22px_rgb(178_34_42/0.28)] transition-[filter,transform] hover:brightness-105 focus-visible:ring-4 focus-visible:ring-[var(--pc-accent)]/30 focus-visible:outline-none active:translate-y-px disabled:cursor-not-allowed disabled:opacity-55"
          >
            {busy ? <Loader2 className="size-5 animate-spin" /> : <Play className="size-5" />} {t("practice.startExam")}
          </button>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm" aria-live="polite">
          <p className="min-w-0 truncate text-xs text-[var(--pc-muted)]">{summary}</p>
          <p className={cn("flex items-center gap-2 font-medium", pool === 0 || poolFailed ? "text-[var(--pc-accent)]" : "text-[var(--pc-title)]")}>
            <FileCheck2 className="size-4 shrink-0 text-[var(--pc-accent)]" aria-hidden />
            <span data-testid="practice-pool">{poolText}</span>
          </p>
        </div>
        {listeningHint && (
          <p className="mt-2 text-sm text-[var(--pc-text)]" data-testid="listening-hint">
            {listeningHint}{" "}
            <Link href="/practice/choukai" className="font-medium text-[var(--pc-accent)] underline">
              {t("practice.openChoukai")}
            </Link>
          </p>
        )}
      </section>

      {/* Statistik dan riwayat di bawah kontrol */}
      <section aria-label={t("practice.statsLabel")} className="mt-7 grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <Stat
          icon={<Layers className="size-6" strokeWidth={1.8} />}
          label={t("practice.statTotal")}
          hint={t("practice.statTotalHint")}
          value={avail ? fmt(avail.total) : null}
          sub={avail && <span className="text-[var(--pc-muted)]">{t("practice.statAiKeys", { n: fmt(avail.unverified_keys) })}</span>}
        />
        <Stat
          icon={<CircleCheck className="size-6" strokeWidth={1.8} />}
          label={t("practice.statDone")}
          hint={t("practice.statDoneHint")}
          value={bank ? fmt(bank.answered_questions) : null}
          percent={bank ? pct(bank.answered_questions, bank.total_questions) : null}
          bar="bg-emerald-600/75"
        />
        <Stat
          icon={<Clock className="size-6" strokeWidth={1.8} />}
          label={t("practice.statReview")}
          hint={t("practice.statReviewHint")}
          value={reviewCount !== null ? fmt(reviewCount) : null}
          percent={avail && reviewCount !== null ? pct(reviewCount, avail.total) : null}
          bar="bg-[var(--pc-accent)]/80"
        />
        <Stat
          icon={<Bookmark className="size-6" strokeWidth={1.8} />}
          label={t("practice.statBookmark")}
          value={avail ? fmt(avail.bookmarked) : null}
          sub={
            <Link href="/questions" className="font-semibold text-[var(--pc-accent)] underline-offset-4 hover:underline">
              {t("practice.statBookmarkLink")}
            </Link>
          }
        />
      </section>

      <section aria-labelledby="history-title" className="pc-card mt-4 min-w-0 p-4 sm:p-5">
        <h2 id="history-title" className="pc-heading mb-2 flex items-center gap-2 font-bold">
          <History className="size-5" aria-hidden /> {t("practice.historyTitle")}
          {t("practice.historyTitleJa") && (
            <span lang="ja" className="text-xs font-medium text-[var(--pc-muted)]">
              {t("practice.historyTitleJa")}
            </span>
          )}
        </h2>
        {history === null ? (
          <Skeleton className="h-24 w-full" />
        ) : history.length === 0 ? (
          <p className="text-sm text-[var(--pc-muted)]">{t("practice.historyEmpty")}</p>
        ) : (
          <ul className="grid gap-1.5 lg:grid-cols-3 lg:gap-2.5" data-testid="session-history">
            {history.slice(0, HISTORY_LIMIT).map((s) => (
              <HistoryRow key={s.id} s={s} t={t} locale={INTL_LOCALE[locale]} />
            ))}
          </ul>
        )}
        {history && history.length > HISTORY_LIMIT && (
          <p className="mt-2 text-xs text-[var(--pc-muted)]">{t("practice.historyMore", { shown: HISTORY_LIMIT, total: history.length })}</p>
        )}
      </section>
    </div>
  );
}

function SectionTitle({ id, icon, ja, children }: { id?: string; icon: React.ReactNode; ja: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="pc-heading mb-3 flex items-center gap-2.5 text-xl font-bold sm:text-2xl">
      <span aria-hidden>{icon}</span>
      {children}
      {ja && (
        <span lang="ja" className="text-sm font-medium text-[var(--pc-text)] sm:text-base">
          ({ja})
        </span>
      )}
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
    <div className="pc-card flex h-full items-start gap-3.5 p-4">
      <Switch id={id} checked={checked} onCheckedChange={onChange} aria-describedby={`${id}-note`} className="pc-switch mt-0.5" />
      <div className="min-w-0">
        <Label htmlFor={id} className="flex flex-wrap items-center gap-2 text-[15px] leading-snug font-bold text-[var(--pc-title)]">
          {title}
          <Badge variant="outline" className="rounded-full border-[var(--pc-card-border)] bg-[var(--pc-tag-bg)] text-[10px] font-semibold text-[var(--pc-accent)]">
            {tag}
          </Badge>
        </Label>
        <p id={`${id}-note`} className="mt-1 text-xs leading-relaxed text-[var(--pc-text)]">
          {children}
        </p>
      </div>
    </div>
  );
}

function Stat({
  icon,
  label,
  value,
  percent,
  bar,
  hint,
  sub,
}: {
  icon: React.ReactNode;
  label: string;
  value: string | null;
  percent?: number | null;
  bar?: string;
  hint?: string;
  sub?: React.ReactNode;
}) {
  return (
    <article className="pc-card flex items-center gap-3 p-3.5 sm:gap-4 sm:p-5" title={hint}>
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[var(--pc-icon-bg)] text-[var(--pc-accent)] sm:size-12" aria-hidden>
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs leading-tight text-[var(--pc-muted)] sm:text-sm">{label}</p>
        {value === null ? (
          <Skeleton className="mt-1 h-7 w-16" />
        ) : (
          <p className="flex items-baseline justify-between gap-2 text-2xl font-semibold text-[var(--pc-title)] tabular-nums sm:text-[28px]">
            {value}
            {percent !== undefined && percent !== null && <span className="text-sm font-semibold">{percent}%</span>}
          </p>
        )}
        {percent !== undefined && percent !== null && (
          <div className="mt-1 h-1.5 rounded-full bg-[var(--pc-track)]" aria-hidden>
            <div className={cn("h-full rounded-full", bar)} style={{ width: `${Math.min(100, percent)}%` }} />
          </div>
        )}
        {sub && <p className="mt-0.5 truncate text-[11px] font-medium sm:text-xs">{sub}</p>}
      </div>
    </article>
  );
}

function HistoryRow({ s, t, locale }: { s: SessionBrief; t: Tf; locale: string }) {
  const Icon = MODE_ICON[s.mode as Mode] ?? BookOpen;
  const score = s.correct_count !== null && s.total_questions ? pct(s.correct_count, s.total_questions) : null;
  const date = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(s.started_at));
  const modeLabel = (PRACTICE_MODES as readonly { value: string }[]).some((m) => m.value === s.mode) ? t(k(`practice.histMode_${s.mode}`)) : s.mode;
  return (
    <li className="min-w-0">
      <Link
        href={`/practice/session/${s.id}`}
        className="pc-tile flex items-center gap-2 rounded-xl! px-2.5 py-2"
      >
        <Icon className="size-4 shrink-0 text-[var(--pc-muted)]" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-[var(--pc-title)]">{localizeTitle(s.title)}</span>
          <span className="block truncate text-xs text-[var(--pc-muted)]">
            {modeLabel} · {date} · {t("practice.historyQuestions", { a: s.answered, b: s.total_questions })}
          </span>
        </span>
        <Badge variant={s.status === "in_progress" ? "default" : "secondary"} className="shrink-0">
          {t(k(`practice.status_${s.status}`))}
        </Badge>
        {score !== null && (
          <span className="w-10 shrink-0 text-right text-sm font-bold text-emerald-700 tabular-nums dark:text-emerald-400">{score}%</span>
        )}
        <ChevronRight className="size-4 shrink-0 text-[var(--pc-muted)]" aria-hidden />
      </Link>
    </li>
  );
}
