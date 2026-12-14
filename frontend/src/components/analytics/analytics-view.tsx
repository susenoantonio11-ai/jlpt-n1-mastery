"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, LabelList, Pie, PieChart, XAxis, YAxis } from "recharts";
import {
  AlertCircle,
  BarChart3,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  CircleAlert,
  ClipboardList,
  FileDown,
  FileSpreadsheet,
  FileText,
  Flag,
  Gauge,
  Headphones,
  Layers,
  Lightbulb,
  ListChecks,
  RotateCcw,
  SquareCheckBig,
  Target,
  TrendingUp,
} from "lucide-react";
import { toast } from "sonner";
import { LanguageSelect } from "@/components/auth/language-select";
import { BrushLine } from "@/components/cards/vk-dashboard";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { analyticsSchema, type Analytics } from "@/lib/analytics-schemas";
import { I18nProvider, INTL_LOCALE, useI18n, type I18nKey, type Locale, type TVars } from "@/lib/i18n/auth-i18n";
import { CATEGORY_LABEL } from "@/lib/labels";
import type { Category } from "@/lib/schemas";
import { cn } from "@/lib/utils";
import { downloadXlsx, type Cell as XCell } from "@/lib/xlsx-lite";

const RANGES = [7, 30, 90, 365] as const;
const RANGE_KEY: Record<(typeof RANGES)[number], I18nKey> = {
  7: "analytics.range7",
  30: "analytics.range30",
  90: "analytics.range90",
  365: "analytics.range365",
};
const CAT_KEY: Record<Category, I18nKey> = {
  kanji: "analytics.catKanji",
  vocabulary: "analytics.catVocabulary",
  grammar: "analytics.catGrammar",
  reading: "analytics.catReading",
  listening: "analytics.catListening",
};
const CAT_ICON: Record<Category, ReactNode> = {
  kanji: (
    <span lang="ja" className="font-serif-jp text-[15px] leading-none font-bold">
      漢
    </span>
  ),
  vocabulary: <BookOpen className="size-4" />,
  grammar: <Layers className="size-4" />,
  reading: <FileText className="size-4" />,
  listening: <Headphones className="size-4" />,
};
/** Sama dengan MIN_CATEGORY_ANSWERS di backend (analytics_service.py) */
const MIN_CATEGORY_ANSWERS = 10;
/** Kategori terlemah di atas angka ini tidak disebut "perlu ditingkatkan" */
const WEAK_THRESHOLD = 80;
/** Sama dengan ambang insight SRS di backend: 10 soal jatuh tempo atau lebih = prioritas tinggi */
const DUE_HIGH = 10;

type Tf = (key: I18nKey, vars?: TVars) => string;
type Prev = { answered: number; correct: number; active: number };

export function AnalyticsView() {
  return (
    <I18nProvider>
      <AnalyticsInner />
    </I18nProvider>
  );
}

function AnalyticsInner() {
  const { t, locale } = useI18n();
  const [range, setRange] = useState<(typeof RANGES)[number]>(30);
  const [a, setA] = useState<Analytics | null>(null);
  const [prev, setPrev] = useState<Prev | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);

  const nf = useMemo(() => new Intl.NumberFormat(INTL_LOCALE[locale]), [locale]);
  const nf1 = useMemo(() => new Intl.NumberFormat(INTL_LOCALE[locale], { maximumFractionDigits: 1 }), [locale]);
  const dateFmt = useMemo(
    () => new Intl.DateTimeFormat(INTL_LOCALE[locale], { day: "numeric", month: "short", timeZone: "UTC" }),
    [locale],
  );
  const fmtDate = useCallback((d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`)), [dateFmt]);

  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- tampilkan skeleton saat rentang berubah
    setLoading(true);
    setError(null);
    // Pembanding: rentang dua kali lipat dari endpoint yang sama, lalu ambil separuh awalnya.
    // API membatasi range_days <= 365, jadi rentang 1 tahun tidak punya pembanding.
    const prevReq =
      range * 2 <= 365
        ? api(`/analytics?range_days=${range * 2}`, analyticsSchema)
            .then((r): Prev => {
              const older = r.daily.slice(0, Math.max(0, r.daily.length - range));
              return {
                answered: older.reduce((s, d) => s + d.answered, 0),
                correct: older.reduce((s, d) => s + d.correct, 0),
                active: older.filter((d) => d.answered > 0).length,
              };
            })
            .catch(() => null)
        : Promise.resolve(null);
    Promise.all([api(`/analytics?range_days=${range}`, analyticsSchema), prevReq])
      .then(([r, p]) => {
        if (cancelled) return;
        setA(r);
        setPrev(p);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [range, reloadKey]);

  const catLabel = useCallback((c: Category) => t(CAT_KEY[c]), [t]);

  function exportExcel() {
    if (!a) return;
    const sheets = buildSheets(a, t, catLabel, locale);
    downloadXlsx(`manabi-analytics-${a.range_days}d-${new Date().toISOString().slice(0, 10)}.xlsx`, sheets);
    toast.success(t("analytics.exportDone"));
  }
  function exportPdf() {
    toast.info(t("analytics.exportPdfHint"));
    setTimeout(() => window.print(), 300);
  }

  return (
    <div className="manabi-glass manabi-omatsuri manabi-analytics relative" data-testid="analytics-page">
      <SceneBackdrop theme="fuji-temple" />

      <header className="manabi-analytics-hero pb-4">
        <div className="mb-auto flex justify-end pb-6" data-print-hide>
          <LanguageSelect />
        </div>
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="an-hero-glow min-w-0">
            <div className="flex items-center gap-4">
              <span aria-hidden className="vk-red grid size-16 shrink-0 place-items-center rounded-2xl text-white sm:size-[72px]">
                <BarChart3 className="size-8 sm:size-9" strokeWidth={1.8} />
              </span>
              <div className="min-w-0">
                <h1 className="font-serif text-3xl leading-tight font-semibold text-[var(--an-title)] sm:text-[42px]">{t("analytics.title")}</h1>
                <p lang="ja" data-testid="analytics-title-ja" className="flex items-center gap-3 text-[#a3172a] dark:text-[#ffb3b9]">
                  <span className="font-serif-jp text-lg font-semibold tracking-[0.12em] whitespace-nowrap sm:text-xl">{t("analytics.titleJa")}</span>
                  <BrushLine className="h-3 w-16 shrink-0 sm:w-28" />
                </p>
              </div>
            </div>
            <p className="mt-2 text-sm font-medium text-[var(--an-text)] sm:text-[15px]">{t("analytics.subtitle")}</p>
            <p data-print-only className="mt-1 text-xs">
              {t("analytics.reportTitle")} · {t(RANGE_KEY[range])} · {t("analytics.generatedAt")}: {new Date().toLocaleString(INTL_LOCALE[locale])}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2" data-print-hide>
            <div role="group" aria-label={t("analytics.rangeLabel")} className="flex flex-wrap gap-1.5">
              {RANGES.map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={range === r}
                  onClick={() => setRange(r)}
                  className={cn(
                    "h-9 rounded-full border px-4 text-sm font-semibold shadow-sm transition-colors",
                    range === r
                      ? "vk-red border-transparent text-white"
                      : "border-[var(--an-card-border)] bg-white/90 text-[var(--an-text)] hover:bg-white dark:bg-white/10 dark:hover:bg-white/15",
                  )}
                >
                  {t(RANGE_KEY[r])}
                </button>
              ))}
            </div>
            <span className="mx-1 hidden h-6 w-px bg-[var(--an-card-border)] sm:block" aria-hidden />
            <Button variant="outline" size="sm" className="h-9 rounded-full bg-white/90 dark:bg-white/10" onClick={exportPdf} disabled={!a}>
              <FileDown /> {t("analytics.exportPdf")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-9 rounded-full bg-white/90 dark:bg-white/10"
              onClick={exportExcel}
              disabled={!a}
              data-testid="export-excel"
            >
              <FileSpreadsheet /> {t("analytics.exportExcel")}
            </Button>
          </div>
        </div>
      </header>

      {error && (
        <Alert variant="destructive" className="mb-4 bg-white/90 dark:bg-black/40" role="alert">
          <AlertCircle />
          <AlertDescription>
            {t("analytics.loadError")} {error}
            <Button variant="outline" size="sm" className="mt-2 w-fit" onClick={() => setReloadKey((k) => k + 1)}>
              <RotateCcw /> {t("analytics.retry")}
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {!a ? (
        error ? null : <LoadingSkeleton />
      ) : (
        <div className={cn("space-y-4 transition-opacity", loading && "opacity-60")} aria-busy={loading}>
          {a.total_answered === 0 && (
            <section className="an-card flex flex-wrap items-center gap-4 p-5" data-testid="analytics-empty">
              <span className="grid size-11 place-items-center rounded-xl bg-[var(--an-icon-bg)] text-[var(--an-accent)]">
                <ClipboardList className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{t("analytics.emptyTitle")}</p>
                <p className="text-sm text-[var(--an-muted)]">{t("analytics.emptyText")}</p>
              </div>
              <Button asChild className="vk-red rounded-full">
                <Link href="/practice">{t("analytics.emptyCta")}</Link>
              </Button>
            </section>
          )}

          <Kpis a={a} prev={prev} range={range} t={t} nf={nf} nf1={nf1} />

          <div className="grid gap-4 lg:grid-cols-12">
            <ActivityCard a={a} t={t} fmtDate={fmtDate} className="lg:col-span-7" />
            <AccuracyCard a={a} t={t} fmtDate={fmtDate} nf1={nf1} className="lg:col-span-5" />
          </div>

          <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr_1.1fr]">
            <CategoryCard a={a} t={t} locale={locale} catLabel={catLabel} nf={nf} nf1={nf1} />
            <SrsCard a={a} t={t} nf={nf} nf1={nf1} />
            <AnalysisCard a={a} t={t} locale={locale} catLabel={catLabel} nf={nf} nf1={nf1} />
          </div>

          <h2 className="pt-2 font-serif text-xl font-semibold text-[var(--an-title)]">{t("analytics.detailTitle")}</h2>
          <div className="grid gap-4 lg:grid-cols-2">
            <ForecastCard a={a} t={t} fmtDate={fmtDate} />
            <DifficultyCard a={a} t={t} />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <GrammarCard a={a} t={t} />
            <WeakCard a={a} t={t} />
          </div>
          <MockCard a={a} t={t} locale={locale} />
        </div>
      )}
    </div>
  );
}

/* ---------- Bagian kecil ---------- */

function CardTitle({ icon, children, extra }: { icon: ReactNode; children: ReactNode; extra?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-base font-bold text-[var(--an-accent)] dark:text-[#ffb3b9] [&_svg]:size-[18px]">
        {icon}
        {children}
      </h2>
      {extra}
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="grid min-h-28 place-items-center rounded-xl border border-dashed border-[var(--an-card-border)] p-4 text-center text-sm text-[var(--an-muted)]">{children}</p>;
}

function LoadingSkeleton() {
  return (
    <div className="space-y-4" aria-busy data-testid="analytics-loading">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-[88px] rounded-[1.25rem]" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-12">
        <Skeleton className="h-72 rounded-[1.25rem] lg:col-span-7" />
        <Skeleton className="h-72 rounded-[1.25rem] lg:col-span-5" />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-64 rounded-[1.25rem]" />
        ))}
      </div>
    </div>
  );
}

function Delta({ value, suffix, testId }: { value: number | "new" | null; suffix?: string; testId?: string }) {
  if (value === null) return null;
  const up = value === "new" || value > 0;
  const zero = value === 0;
  return (
    <span
      data-testid={testId}
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
        zero
          ? "bg-[var(--an-track)] text-[var(--an-muted)]"
          : up
            ? "bg-[var(--an-good-bg)] text-[var(--an-good-fg)]"
            : "bg-[var(--an-bad-bg)] text-[var(--an-bad-fg)]",
      )}
    >
      {!zero && <span aria-hidden>{up ? "▲" : "▼"}</span>}
      {value === "new" ? suffix : `${value > 0 ? "+" : ""}${value}${suffix ?? ""}`}
    </span>
  );
}

function Kpis({ a, prev, range, t, nf, nf1 }: { a: Analytics; prev: Prev | null; range: number; t: Tf; nf: Intl.NumberFormat; nf1: Intl.NumberFormat }) {
  const answeredDelta: number | "new" | null = prev
    ? prev.answered > 0
      ? Math.round(((a.total_answered - prev.answered) * 100) / prev.answered)
      : a.total_answered > 0
        ? "new"
        : null
    : null;
  const prevAcc = prev && prev.answered > 0 ? (prev.correct * 100) / prev.answered : null;
  const accDelta = prevAcc !== null && a.accuracy_pct !== null ? Math.round((a.accuracy_pct - prevAcc) * 10) / 10 : null;
  const activeDelta = prev ? a.active_days - prev.active : null;
  const due = a.srs.due_now;
  const dueLevel = due === 0 ? "none" : due >= DUE_HIGH ? "high" : "normal";
  const compareNote = range >= 365 ? t("analytics.noCompare") : t("analytics.vsPrev", { n: range });

  return (
    <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label={t("analytics.title")}>
      <Kpi icon={<SquareCheckBig />} label={t("analytics.kpiAnswers")} value={nf.format(a.total_answered)} note={compareNote} testId="kpi-answers">
        <Delta value={answeredDelta} suffix={answeredDelta === "new" ? t("analytics.newActivity") : "%"} testId="kpi-answers-delta" />
      </Kpi>
      <Kpi
        icon={<Target />}
        label={t("analytics.kpiAccuracy")}
        value={a.accuracy_pct === null ? t("analytics.noData") : `${nf1.format(a.accuracy_pct)}%`}
        note={compareNote}
        testId="kpi-accuracy"
      >
        <Delta value={accDelta} suffix={` ${t("analytics.points")}`} />
      </Kpi>
      <Kpi
        icon={<CalendarDays />}
        label={t("analytics.kpiActive")}
        value={t("analytics.activeOf", { n: a.active_days, total: a.range_days })}
        note={compareNote}
        testId="kpi-active"
      >
        <Delta value={activeDelta} suffix={` ${t("analytics.days")}`} />
      </Kpi>
      <Kpi icon={<Layers />} label={t("analytics.kpiDue")} value={nf.format(due)} testId="kpi-due">
        <span
          className={cn(
            "rounded-full px-2 py-0.5 text-xs font-semibold",
            dueLevel === "high"
              ? "bg-[var(--an-bad-bg)] text-[var(--an-bad-fg)]"
              : dueLevel === "normal"
                ? "bg-[#fdf0d8] text-[#8a5a12] dark:bg-[#5a4012]/40 dark:text-[#f3cf8e]"
                : "bg-[var(--an-good-bg)] text-[var(--an-good-fg)]",
          )}
        >
          {t(dueLevel === "high" ? "analytics.dueHigh" : dueLevel === "normal" ? "analytics.dueNormal" : "analytics.dueNone")}
        </span>
      </Kpi>
    </section>
  );
}

function Kpi({ icon, label, value, note, testId, children }: { icon: ReactNode; label: string; value: string; note?: string; testId: string; children?: ReactNode }) {
  return (
    <div className="an-card flex items-center gap-3.5 p-4" data-testid={testId}>
      <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-[var(--an-icon-bg)] text-[var(--an-accent)] dark:text-[#ffb3b9] [&_svg]:size-6">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm text-[var(--an-muted)]">{label}</p>
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <p className="text-2xl font-bold tabular-nums">{value}</p>
          {children}
        </div>
        {note && <p className="mt-0.5 truncate text-[11px] text-[var(--an-muted)]">{note}</p>}
      </div>
    </div>
  );
}

function ActivityCard({ a, t, fmtDate, className }: { a: Analytics; t: Tf; fmtDate: (d: string) => string; className?: string }) {
  const weekly = a.range_days > 31;
  const series = weekly ? a.weekly : a.daily;
  const rows = series.map((d) => ({ label: fmtDate(d.date), correct: d.correct, incorrect: d.answered - d.correct }));
  const config = {
    correct: { label: t("analytics.correct"), color: "var(--an-correct)" },
    incorrect: { label: t("analytics.incorrect"), color: "var(--an-incorrect)" },
  } satisfies ChartConfig;
  return (
    <section className={cn("an-card an-wave p-5", className)} data-testid="activity-card">
      <CardTitle icon={<BarChart3 />}>{t(weekly ? "analytics.activityWeekly" : "analytics.activityDaily")}</CardTitle>
      {a.total_answered === 0 ? (
        <Empty>{t("analytics.emptyText")}</Empty>
      ) : (
        <ChartContainer config={config} className="h-60 w-full">
          <BarChart data={rows} margin={{ left: -16, right: 4, top: 8 }}>
            <CartesianGrid vertical={false} strokeDasharray="3 3" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} />
            <ChartTooltip cursor={{ fill: "var(--an-track)", opacity: 0.6 }} content={<ChartTooltipContent />} />
            <ChartLegend content={<ChartLegendContent />} />
            <Bar dataKey="correct" stackId="a" fill="var(--color-correct)" />
            <Bar dataKey="incorrect" stackId="a" fill="var(--color-incorrect)" radius={[3, 3, 0, 0]} />
          </BarChart>
        </ChartContainer>
      )}
    </section>
  );
}

function AccuracyCard({ a, t, fmtDate, nf1, className }: { a: Analytics; t: Tf; fmtDate: (d: string) => string; nf1: Intl.NumberFormat; className?: string }) {
  const rows = a.weekly.filter((w) => w.answered > 0 && w.accuracy_pct !== null).map((w) => ({ label: fmtDate(w.date), accuracy: w.accuracy_pct as number }));
  const config = { accuracy: { label: `${t("analytics.accuracy")} (%)`, color: "var(--an-line)" } } satisfies ChartConfig;
  const change = rows.length >= 2 ? Math.round((rows[rows.length - 1].accuracy - rows[0].accuracy) * 10) / 10 : null;
  const min = rows.length ? Math.max(0, Math.floor((Math.min(...rows.map((r) => r.accuracy)) - 10) / 10) * 10) : 0;
  return (
    <section className={cn("an-card an-wave p-5", className)} data-testid="accuracy-card">
      <CardTitle icon={<TrendingUp />}>{t("analytics.accuracyWeekly")}</CardTitle>
      {rows.length < 2 ? (
        <Empty>{t("analytics.accNeedTwo")}</Empty>
      ) : (
        <>
          <ChartContainer config={config} className="h-52 w-full">
            <AreaChart data={rows} margin={{ left: 0, right: 18, top: 22 }}>
              <defs>
                <linearGradient id="an-acc-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--an-line)" stopOpacity={0.22} />
                  <stop offset="100%" stopColor="var(--an-line)" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={12} />
              <YAxis domain={[min, 100]} tickLine={false} axisLine={false} width={46} tickFormatter={(v: number) => `${v}%`} />
              <ChartTooltip content={<ChartTooltipContent />} />
              <Area
                isAnimationActive={false}
                dataKey="accuracy"
                type="monotone"
                stroke="var(--color-accuracy)"
                strokeWidth={2}
                fill="url(#an-acc-fill)"
                dot={{ r: 3.5, fill: "#fff", stroke: "var(--color-accuracy)", strokeWidth: 2 }}
              >
                {rows.length <= 8 && (
                  <LabelList dataKey="accuracy" position="top" offset={8} className="fill-[var(--an-text)] text-[11px] font-semibold" formatter={(v: unknown) => `${nf1.format(Number(v))}%`} />
                )}
              </Area>
            </AreaChart>
          </ChartContainer>
          {change !== null && (
            <p className="mt-2 text-xs text-[var(--an-muted)]">{t("analytics.accChange", { sign: change > 0 ? "+" : "", n: nf1.format(change) })}</p>
          )}
        </>
      )}
    </section>
  );
}

function CategoryCard({ a, t, locale, catLabel, nf, nf1 }: { a: Analytics; t: Tf; locale: Locale; catLabel: (c: Category) => string; nf: Intl.NumberFormat; nf1: Intl.NumberFormat }) {
  return (
    <section className="an-card an-wave p-5" data-testid="category-card">
      <CardTitle icon={<ListChecks />}>{t("analytics.perCategory")}</CardTitle>
      <ul className="space-y-3.5">
        {a.categories.map((c) => (
          <li key={c.category} className="grid grid-cols-[1.75rem_6.75rem_minmax(3rem,1fr)_4.75rem] items-center gap-2.5 text-sm">
            <span aria-hidden className="grid size-7 place-items-center rounded-lg bg-[var(--an-icon-bg)] text-[var(--an-accent)] dark:text-[#ffb3b9]">
              {CAT_ICON[c.category]}
            </span>
            <span className="truncate font-semibold">
              {catLabel(c.category)}
              {locale !== "ja" && (
                <span lang="ja" className="ml-1 text-xs font-normal text-[var(--an-muted)]">
                  {CATEGORY_LABEL[c.category].ja}
                </span>
              )}
            </span>
            <span
              className="h-2.5 overflow-hidden rounded-full bg-[var(--an-track)]"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={c.accuracy_pct ?? 0}
              aria-label={`${t("analytics.accuracy")} ${catLabel(c.category)}`}
            >
              <span className="an-bar block h-full rounded-full" style={{ width: `${c.accuracy_pct ?? 0}%` }} />
            </span>
            <span className="text-right tabular-nums">
              {c.answered ? (
                <>
                  <b>{nf1.format(c.accuracy_pct ?? 0)}%</b>
                  <span className="block text-[11px] text-[var(--an-muted)]">{t("analytics.ofAnswers", { n: nf.format(c.answered) })}</span>
                </>
              ) : (
                <span className="text-xs text-[var(--an-muted)]">{t("analytics.notAnswered")}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SrsCard({ a, t, nf, nf1 }: { a: Analytics; t: Tf; nf: Intl.NumberFormat; nf1: Intl.NumberFormat }) {
  const { tracked, mature, young, due_now } = a.srs;
  const slices = [
    { key: "mature", label: t("analytics.srsMature"), hint: t("analytics.srsMatureHint"), value: mature, color: "var(--an-srs-mature)" },
    { key: "young", label: t("analytics.srsYoung"), hint: t("analytics.srsYoungHint"), value: young, color: "var(--an-srs-young)" },
    { key: "new", label: t("analytics.srsNew"), hint: t("analytics.srsNewHint"), value: a.srs.new, color: "var(--an-srs-new)" },
  ];
  return (
    <section className="an-card an-wave p-5" data-testid="srs-card">
      <CardTitle icon={<Layers />}>{t("analytics.srsTitle")}</CardTitle>
      {tracked === 0 ? (
        <Empty>{t("analytics.srsEmpty")}</Empty>
      ) : (
        <>
          <div className="flex items-center gap-4">
            <div className="relative size-36 shrink-0">
              <PieChart width={144} height={144}>
                <Pie data={slices} dataKey="value" nameKey="label" innerRadius={46} outerRadius={68} paddingAngle={slices.filter((s) => s.value > 0).length > 1 ? 2 : 0} stroke="none" isAnimationActive={false}>
                  {slices.map((s) => (
                    <Cell key={s.key} fill={s.color} />
                  ))}
                </Pie>
              </PieChart>
              <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
                <p className="text-xl leading-none font-bold tabular-nums">{nf.format(tracked)}</p>
                <p className="text-[11px] text-[var(--an-muted)]">{t("analytics.srsCards")}</p>
              </div>
            </div>
            <ul className="min-w-0 flex-1 space-y-2 text-sm">
              {slices.map((s) => (
                <li key={s.key} title={s.hint}>
                  <div className="flex items-center gap-2">
                    <span aria-hidden className="size-3 shrink-0 rounded-sm" style={{ background: s.color }} />
                    <span className="flex-1 truncate">{s.label}</span>
                    <span className="font-semibold tabular-nums">{nf1.format((s.value * 100) / tracked)}%</span>
                  </div>
                  <p className="pl-5 text-[11px] text-[var(--an-muted)]">
                    {nf.format(s.value)} · {s.hint}
                  </p>
                </li>
              ))}
            </ul>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--an-card-border)] pt-3 text-sm">
            <span>{t("analytics.srsDueLine", { n: nf.format(due_now) })}</span>
            {due_now > 0 && (
              <Button asChild size="sm" className="vk-red h-8 rounded-full" data-print-hide>
                <Link href="/practice?mode=review">
                  <RotateCcw /> {t("analytics.reviewNow")}
                </Link>
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function AnalysisCard({ a, t, locale, catLabel, nf, nf1 }: { a: Analytics; t: Tf; locale: Locale; catLabel: (c: Category) => string; nf: Intl.NumberFormat; nf1: Intl.NumberFormat }) {
  const rated = a.categories.filter((c) => c.answered >= MIN_CATEGORY_ANSWERS && c.accuracy_pct !== null);
  const enough = a.total_answered >= a.min_answers_for_insights && rated.length > 0;
  const sorted = [...rated].sort((x, y) => (y.accuracy_pct ?? 0) - (x.accuracy_pct ?? 0));
  const best = sorted[0];
  const worst = sorted.length >= 2 ? sorted[sorted.length - 1] : null;
  const weak = worst && (worst.accuracy_pct ?? 0) < WEAK_THRESHOLD ? worst : null;
  const focus = weak ?? worst ?? best;
  return (
    <section className="an-card an-wave p-5" data-testid="analysis-card">
      <CardTitle icon={<Lightbulb />}>{t("analytics.analysisTitle")}</CardTitle>
      {!enough ? (
        <Empty>
          <span data-testid="insights-empty">
            {t("analytics.analysisEmpty", { min: a.min_answers_for_insights, cmin: MIN_CATEGORY_ANSWERS, n: nf.format(a.total_answered) })}
          </span>
        </Empty>
      ) : (
        <div className="space-y-2.5 text-sm">
          <Point tone="good" icon={<CheckCircle2 />} title={t("analytics.strength")}>
            {t("analytics.strengthText", { cat: catLabel(best.category), pct: nf1.format(best.accuracy_pct ?? 0), n: nf.format(best.answered) })}
          </Point>
          <Point tone="bad" icon={<CircleAlert />} title={t("analytics.weakness")}>
            {weak
              ? t("analytics.weaknessText", { cat: catLabel(weak.category), pct: nf1.format(weak.accuracy_pct ?? 0), n: nf.format(weak.answered) })
              : t("analytics.noWeakness", { pct: WEAK_THRESHOLD })}
          </Point>
          <Point tone="neutral" icon={<Gauge />} title={t("analytics.recommendation")}>
            {t("analytics.recommendText", { cat: catLabel(focus.category) })}{" "}
            <Link href={`/practice?mode=learning&category=${focus.category}&count=15`} className="font-semibold text-[var(--an-accent)] underline-offset-2 hover:underline dark:text-[#ffb3b9]" data-print-hide>
              {t("analytics.practiceNow")}
            </Link>
          </Point>
          <Point tone="neutral" icon={<Flag />} title={t("analytics.priority")}>
            {a.srs.due_now > 0 ? t("analytics.priorityDue", { n: nf.format(a.srs.due_now) }) : t("analytics.priorityCat", { cat: catLabel(focus.category) })}
          </Point>
          {a.insights.length > 0 && (
            <div className="border-t border-[var(--an-card-border)] pt-2.5">
              <p className="text-xs font-semibold text-[var(--an-muted)]">{t("analytics.serverInsights")}</p>
              {locale !== "id" && <p className="text-[11px] text-[var(--an-muted)] italic">{t("analytics.serverInsightsNote")}</p>}
              <ul className="mt-1 space-y-1.5">
                {a.insights.map((i) => (
                  <li key={i.kind} lang="id">
                    <p className="font-medium">{i.text}</p>
                    <p className="text-[11px] text-[var(--an-muted)]">{t("analytics.evidence", { e: i.evidence })}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Point({ tone, icon, title, children }: { tone: "good" | "bad" | "neutral"; icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "flex gap-2.5 rounded-xl p-2.5 [&>svg]:mt-0.5 [&>svg]:size-5 [&>svg]:shrink-0",
        tone === "good" && "bg-[var(--an-good-bg)] [&>svg]:text-[var(--an-good-fg)]",
        tone === "bad" && "bg-[var(--an-bad-bg)] [&>svg]:text-[var(--an-bad-fg)]",
        tone === "neutral" && "bg-white/60 dark:bg-white/5 [&>svg]:text-[var(--an-accent)]",
      )}
    >
      {icon}
      <div className="min-w-0">
        <p className="font-semibold">{title}</p>
        <p className="text-[13px] text-[var(--an-text)]/90">{children}</p>
      </div>
    </div>
  );
}

function ForecastCard({ a, t, fmtDate }: { a: Analytics; t: Tf; fmtDate: (d: string) => string }) {
  const config = { due: { label: t("analytics.due"), color: "var(--an-srs-young)" } } satisfies ChartConfig;
  const rows = a.srs.forecast.map((f) => ({ label: fmtDate(f.date), due: f.answered }));
  return (
    <section className="an-card p-5">
      <CardTitle icon={<CalendarDays />}>{t("analytics.forecastTitle")}</CardTitle>
      {a.srs.tracked === 0 ? (
        <Empty>{t("analytics.srsEmpty")}</Empty>
      ) : (
        <>
          <ChartContainer config={config} className="h-44 w-full">
            <BarChart data={rows} margin={{ left: -16, right: 4, top: 8 }}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={12} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} />
              <ChartTooltip cursor={{ fill: "var(--an-track)", opacity: 0.6 }} content={<ChartTooltipContent />} />
              <Bar dataKey="due" fill="var(--color-due)" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ChartContainer>
          <p className="mt-1 text-xs text-[var(--an-muted)]">{t("analytics.forecastHint")}</p>
        </>
      )}
    </section>
  );
}

function DifficultyCard({ a, t }: { a: Analytics; t: Tf }) {
  return (
    <section className="an-card p-5">
      <CardTitle icon={<Gauge />}>{t("analytics.difficultyTitle")}</CardTitle>
      <div className="grid grid-cols-5 gap-2 text-center">
        {a.difficulties.map((d) => (
          <div key={d.difficulty} className="rounded-xl border border-[var(--an-card-border)] bg-white/50 p-2 dark:bg-white/5">
            <p className="text-xs text-[var(--an-muted)]">{t("analytics.level", { n: d.difficulty })}</p>
            <p className="font-semibold tabular-nums">{d.accuracy_pct === null ? "-" : `${Math.round(d.accuracy_pct)}%`}</p>
            <p className="text-[11px] text-[var(--an-muted)]">{t("analytics.answersShort", { n: d.answered })}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function GrammarCard({ a, t }: { a: Analytics; t: Tf }) {
  return (
    <section className="an-card p-5">
      <CardTitle icon={<Layers />}>{t("analytics.grammarTitle")}</CardTitle>
      <p className="-mt-2 mb-2 text-xs text-[var(--an-muted)]">{t("analytics.grammarHint")}</p>
      {a.grammar.length === 0 ? (
        <Empty>{t("analytics.grammarEmpty")}</Empty>
      ) : (
        <ul className="divide-y divide-[var(--an-card-border)] text-sm">
          {a.grammar.map((g) => (
            <li key={g.grammar_id} className="flex items-center justify-between gap-2 py-2">
              <Link href={`/grammar/${g.grammar_id}`} className="min-w-0 hover:underline">
                <span lang="ja" className="font-medium">
                  {g.pattern}
                </span>
                {g.meaning_id && <span className="text-[var(--an-muted)]"> · {g.meaning_id}</span>}
              </Link>
              <span className="shrink-0 tabular-nums">
                {Math.round(g.accuracy_pct)}%{" "}
                <span className="text-[var(--an-muted)]">
                  ({g.correct}/{g.attempts})
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function WeakCard({ a, t }: { a: Analytics; t: Tf }) {
  return (
    <section className="an-card p-5">
      <CardTitle icon={<CircleAlert />}>{t("analytics.weakTitle")}</CardTitle>
      <p className="-mt-2 mb-2 text-xs text-[var(--an-muted)]">{t("analytics.weakHint")}</p>
      {a.weak_questions.length === 0 ? (
        <Empty>{t("analytics.weakEmpty")}</Empty>
      ) : (
        <ul className="divide-y divide-[var(--an-card-border)] text-sm" data-testid="weak-questions">
          {a.weak_questions.map((q) => (
            <li key={q.question_id} className="flex items-center justify-between gap-2 py-2">
              <Link href={`/questions/${q.question_id}`} className="min-w-0 truncate hover:underline">
                <span className="mr-1 text-xs text-[var(--an-muted)]">{CATEGORY_LABEL[q.category].ja}</span>
                <span lang="ja">{q.stem_excerpt}</span>
              </Link>
              <span className="shrink-0 tabular-nums">
                {q.correct}/{q.attempts}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function MockCard({ a, t, locale }: { a: Analytics; t: Tf; locale: Locale }) {
  return (
    <section className="an-card p-5">
      <CardTitle icon={<ClipboardList />}>{t("analytics.mockTitle")}</CardTitle>
      <p className="-mt-2 mb-2 text-xs text-[var(--an-muted)]">{t("analytics.mockHint")}</p>
      {a.mocks.length === 0 ? (
        <Empty>{t("analytics.mockEmpty")}</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[var(--an-muted)]">
                <th className="py-1 font-normal">{t("analytics.date")}</th>
                <th className="py-1 font-normal">{t("analytics.format")}</th>
                <th className="py-1 text-right font-normal">{t("analytics.correctCol")}</th>
                <th className="py-1 text-right font-normal">{t("analytics.sectionEstimate")}</th>
              </tr>
            </thead>
            <tbody>
              {a.mocks.map((m) => (
                <tr key={m.session_id} className="border-t border-[var(--an-card-border)]">
                  <td className="py-1.5">
                    <Link href={`/practice/session/${m.session_id}`} className="hover:underline">
                      {new Date(m.submitted_at).toLocaleDateString(INTL_LOCALE[locale])}
                    </Link>
                  </td>
                  <td className="py-1.5">{m.title}</td>
                  <td className="py-1.5 text-right tabular-nums">
                    {m.correct}/{m.total}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{sectionText(m.sections) || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function sectionText(sections: Record<string, unknown>[]): string {
  return sections.map((s) => `${String(s.section)} ${String(s.scaled_estimate)}`).join(" · ");
}

/* ---------- Ekspor Excel (dari data yang sudah dimuat, tanpa request tambahan) ---------- */

function buildSheets(a: Analytics, t: Tf, catLabel: (c: Category) => string, locale: Locale) {
  const pct = (v: number | null) => (v === null ? null : v);
  const summary: XCell[][] = [
    [t("analytics.reportTitle")],
    [t("analytics.generatedAt"), new Date().toLocaleString(INTL_LOCALE[locale])],
    [t("analytics.rangeDays"), a.range_days],
    [t("analytics.timezone"), a.timezone],
    [],
    [t("analytics.metric"), t("analytics.value")],
    [t("analytics.kpiAnswers"), a.total_answered],
    [t("analytics.correct"), a.total_correct],
    [`${t("analytics.kpiAccuracy")} (%)`, pct(a.accuracy_pct)],
    [t("analytics.kpiActive"), a.active_days],
    [t("analytics.kpiDue"), a.srs.due_now],
  ];
  const dayRows = (list: Analytics["daily"]): XCell[][] => [
    [t("analytics.date"), t("analytics.answered"), t("analytics.correct"), t("analytics.wrong"), `${t("analytics.accuracy")} (%)`],
    ...list.map((d) => [d.date, d.answered, d.correct, d.answered - d.correct, pct(d.accuracy_pct)]),
  ];
  return [
    { name: t("analytics.sheetSummary"), rows: summary },
    { name: t("analytics.sheetDaily"), rows: dayRows(a.daily) },
    { name: t("analytics.sheetWeekly"), rows: dayRows(a.weekly) },
    {
      name: t("analytics.sheetCategory"),
      rows: [
        [t("analytics.category"), t("analytics.answered"), t("analytics.correct"), `${t("analytics.accuracy")} (%)`],
        ...a.categories.map((c) => [catLabel(c.category), c.answered, c.correct, pct(c.accuracy_pct)]),
      ],
    },
    {
      name: t("analytics.sheetSrs"),
      rows: [
        [t("analytics.metric"), t("analytics.count")],
        [t("analytics.srsCards"), a.srs.tracked],
        [t("analytics.srsMature"), a.srs.mature],
        [t("analytics.srsYoung"), a.srs.young],
        [t("analytics.srsNew"), a.srs.new],
        [t("analytics.kpiDue"), a.srs.due_now],
        [],
        [t("analytics.date"), t("analytics.due")],
        ...a.srs.forecast.map((f) => [f.date, f.answered]),
      ],
    },
    {
      name: t("analytics.sheetGrammar"),
      rows: [
        [t("analytics.pattern"), t("analytics.attempts"), t("analytics.correct"), `${t("analytics.accuracy")} (%)`],
        ...a.grammar.map((g) => [g.pattern, g.attempts, g.correct, g.accuracy_pct]),
      ],
    },
    {
      name: t("analytics.sheetWeak"),
      rows: [
        [t("analytics.code"), t("analytics.category"), t("analytics.question"), t("analytics.attempts"), t("analytics.correct")],
        ...a.weak_questions.map((q) => [q.code, catLabel(q.category), q.stem_excerpt, q.attempts, q.correct]),
      ],
    },
    {
      name: t("analytics.sheetMock"),
      rows: [
        [t("analytics.date"), t("analytics.format"), t("analytics.correctCol"), t("analytics.answered"), t("analytics.sectionEstimate")],
        ...a.mocks.map((m) => [m.submitted_at.slice(0, 10), m.title, m.correct, m.total, sectionText(m.sections)]),
      ],
    },
  ];
}
