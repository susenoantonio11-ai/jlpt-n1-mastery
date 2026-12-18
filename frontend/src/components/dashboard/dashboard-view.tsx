"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Award,
  BarChart3,
  Bookmark,
  BookOpen,
  CalendarDays,
  Flame,
  Goal,
  GraduationCap,
  Layers,
  RefreshCw,
  Shuffle,
  Target,
  Trophy,
  type LucideIcon,
} from "lucide-react";
import { InlineNote, LinkCard, Panel, SectionTitle, SkeletonBlock, StatTile } from "@/components/manabi";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { api } from "@/lib/api";
import { INTL_LOCALE, useI18n, type I18nKey, type TVars } from "@/lib/i18n/auth-i18n";
import { localizeTitle } from "@/lib/i18n/server-text";
import { planKindName } from "@/lib/labels";
import { sessionBriefSchema, type SessionBrief } from "@/lib/practice-schemas";
import { dashboardSchema, type Dashboard } from "@/lib/schemas";
import { CategoryPerformance } from "./category-performance";
import { WeeklyActivityChart } from "./weekly-activity-chart";

/**
 * Dashboard MANABI, desain "Dashboard Momiji" yang disetujui (Desember 2026).
 *
 * Susunan tetap persis mockup: sapaan di atas pemandangan Momiji, empat KPI, dua panel analitik,
 * Start Learning (Study, Random, Review, Bookmarks), lalu Exam Score, Mock Exam Score, dan Study Schedule.
 * Permukaan putih bersih lewat token .manabi-home (turunan .md-scope). Semua angka dari API yang sudah ada:
 * GET /dashboard/summary dan GET /practice/sessions. Tidak ada angka contoh.
 */
function useDT() {
  const { t, locale } = useI18n();
  return { t, d: (k: string, v?: TVars) => t(`dash.${k}` as I18nKey, v), locale, intl: INTL_LOCALE[locale] };
}

function greeting(tz: string) {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: tz }).format(new Date()));
  // Sapaan Jepang sesuai jam di zona waktu user: pagi, siang/sore, malam.
  if (h >= 4 && h < 11) return "おはようございます";
  if (h >= 11 && h < 18) return "こんにちは";
  return "こんばんは";
}

const MODES: { id: "learning" | "random" | "review" | "bookmark"; icon: LucideIcon }[] = [
  { id: "learning", icon: BookOpen },
  { id: "random", icon: Shuffle },
  { id: "review", icon: RefreshCw },
  { id: "bookmark", icon: Bookmark },
];

export function DashboardView() {
  const { d } = useDT();
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Riwayat sesi untuk Exam Score dan Mock Exam Score; null = sedang dimuat
  const [sessions, setSessions] = useState<SessionBrief[] | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    api("/practice/sessions?limit=100", sessionBriefSchema.array())
      .then(setSessions)
      .catch(() => setSessions([]));
    try {
      setData(await api("/dashboard/summary", dashboardSchema));
    } catch (e) {
      setError(e instanceof Error ? e.message : "");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch awal saat mount
    void load();
  }, [load]);

  return (
    <div className="md-scope manabi-home" data-testid="dashboard">
      <SceneBackdrop theme="momiji-dashboard" />
      {loading && !data ? (
        <DashboardSkeleton />
      ) : error !== null && !data ? (
        <div className="md-panel mx-auto mt-10 flex max-w-xl items-start gap-3 p-5" role="alert">
          <AlertCircle className="mt-0.5 size-5 shrink-0 text-[var(--md-accent)]" aria-hidden />
          <div>
            <p className="font-semibold text-[var(--md-ink)]">{d("loadFailTitle")}</p>
            <p className="mt-1 text-sm">{error || d("loadFail")}</p>
            <button type="button" className="md-btn-ghost mt-2 -ml-3" onClick={() => void load()}>
              <RefreshCw className="size-4" aria-hidden /> {d("retry")}
            </button>
          </div>
        </div>
      ) : data ? (
        <DashboardBody data={data} sessions={sessions} />
      ) : null}
    </div>
  );
}

function DashboardBody({ data, sessions }: { data: Dashboard; sessions: SessionBrief[] | null }) {
  const { t, d, locale } = useDT();
  const { totals, streak, daily_target: target } = data;
  const isEmpty = totals.total_answers === 0;
  const fmt = useMemo(() => new Intl.NumberFormat(INTL_LOCALE[locale]), [locale]);

  return (
    <div className="manabi-home-stack">
      {/* Sapaan di atas pemandangan Momiji (lapisan latar ada di SceneBackdrop) */}
      <header className="manabi-home-hero">
        <div className="manabi-home-greeting">
          <h1 className="manabi-home-title">
            <span lang="ja" data-testid="greeting-ja">
              {greeting(data.timezone)}
            </span>
            <span lang="ja">、</span>
            <strong>{data.display_name}</strong>
            <span lang="ja" data-testid="greeting-san">
              {" "}
              さん
            </span>
          </h1>
          <p lang="ja" className="manabi-home-jp">
            今日も一緒に、少しずつ学びましょう。
          </p>
          {locale !== "ja" && <p className="manabi-home-sub">{d("heroSub")}</p>}
        </div>
      </header>

      <section aria-label={d("summary")} className="manabi-home-kpis">
        <StatTile
          icon={BookOpen}
          label={d("studyProgress")}
          value={`${totals.progress_pct.toFixed(0)}%`}
          meter={totals.progress_pct}
          footer={d("bankProgressSub", { done: fmt.format(totals.questions_completed), total: fmt.format(totals.questions_available) })}
        />
        <StatTile
          icon={Goal}
          label={d("accuracy")}
          value={totals.accuracy_pct === null ? "–" : `${totals.accuracy_pct.toFixed(1)}%`}
          footer={isEmpty ? d("noAnswers") : d("accuracySub", { correct: fmt.format(totals.correct_answers), total: fmt.format(totals.total_answers) })}
        />
        <StatTile
          icon={Flame}
          label={d("streak")}
          value={d("days", { n: streak.current_days })}
          footer={streak.current_days > 0 && !streak.studied_today ? d("streakKeep") : d("streakLongest", { n: streak.longest_days })}
          hint={streak.current_days > 0 && !streak.studied_today ? d("streakKeep") : undefined}
        />
        <StatTile
          icon={Target}
          label={d("dailyTarget")}
          value={`${target.answered_today}/${target.target}`}
          meter={target.pct}
          footer={target.pct >= 100 ? d("targetDone") : d("targetLeft", { n: target.target - target.answered_today })}
        />
      </section>

      <div className="manabi-home-analytics">
        <Panel icon={BarChart3} title={d("weekly")} titleId="dash-weekly" description={d("weeklyDesc", { tz: data.timezone })} className="manabi-home-panel">
          <WeeklyActivityChart data={data.weekly_activity} />
          {isEmpty && <p className="md-hint mt-1 text-center">{d("chartEmpty")}</p>}
        </Panel>
        <Panel icon={Award} title={d("byCategory")} titleId="dash-category" description={d("byCategoryDesc")} className="manabi-home-panel">
          <CategoryPerformance data={data.category_performance} overall={totals.accuracy_pct} />
        </Panel>
      </div>

      <section aria-labelledby="dash-start">
        <div className="manabi-home-section-head">
          <SectionTitle id="dash-start" icon={Layers} title={d("startLearning")} />
          <p className="md-panel-desc !mt-0">{d("startLearningDesc")}</p>
        </div>
        <div className="manabi-home-modes">
          {MODES.map((m, i) => (
            <LinkCard
              key={m.id}
              href={m.id === "learning" ? "/practice" : `/practice?mode=${m.id}`}
              icon={m.icon}
              title={t(`lc.mode_${m.id}` as I18nKey)}
              description={t(`lc.modeDesc_${m.id}` as I18nKey)}
              featured={i === 0}
              testId={`dash-mode-${m.id}`}
            />
          ))}
        </div>
      </section>

      <section aria-label={d("results")} className="manabi-home-bottom">
        <ScoreCard kind="exam" sessions={sessions} />
        <ScoreCard kind="mock" sessions={sessions} />
        <LinkCard href="/planner" icon={CalendarDays} title={d("schedule")} description={d("next7")} testId="dash-schedule">
          <ScheduleBody items={data.upcoming_schedule} />
        </LinkCard>
      </section>
    </div>
  );
}

/** Exam Score (sesi mode "exam" dari Exam Center) dan Mock Exam Score (sesi "mock"), sesi terakhir yang sudah selesai. */
function ScoreCard({ kind, sessions }: { kind: "exam" | "mock"; sessions: SessionBrief[] | null }) {
  const { d, intl } = useDT();
  const done = (sessions ?? []).filter((s) => s.mode === kind && (s.status === "submitted" || s.status === "expired"));
  const last = done[0];
  const base = kind === "exam" ? "/exam" : "/mock-exam";
  const href = last ? (kind === "mock" ? `/mock-exam/session/${last.id}` : `/practice/session/${last.id}`) : base;
  const date = last ? new Intl.DateTimeFormat(intl, { day: "numeric", month: "short", year: "numeric" }).format(new Date(last.submitted_at ?? last.started_at)) : "";
  const est = last?.estimated_result;
  const scaled = kind === "mock" && est?.total_estimate != null && est.total_max ? `${Math.round(est.total_estimate)}/${est.total_max}` : null;
  const pctValue = last && last.total_questions ? Math.round(((last.correct_count ?? 0) * 100) / last.total_questions) : null;
  const verdict = est?.verdict === "pass" ? d("verdictPass") : est?.verdict === "fail" ? d("verdictFail") : null;

  return (
    <LinkCard
      href={href}
      icon={kind === "exam" ? Trophy : GraduationCap}
      title={d(kind === "exam" ? "examScore" : "mockScore")}
      description={d(kind === "exam" ? "examScoreDesc" : "mockScoreDesc")}
      testId={`dash-${kind}-score`}
    >
      {sessions === null ? (
        <SkeletonBlock className="mt-3 h-[3.4rem] w-full rounded-xl" />
      ) : !last ? (
        <InlineNote icon={Award}>{d(kind === "exam" ? "noExam" : "noMock")}</InlineNote>
      ) : (
        <span className="manabi-home-score">
          <span className="manabi-home-score-value">{scaled ?? `${pctValue}%`}</span>
          <span className="min-w-0">
            <span className="block truncate text-[var(--md-ink)]">
              {d("correctOf", { correct: last.correct_count ?? 0, total: last.total_questions })}
              {verdict && <span className={`md-badge ml-2 ${est?.verdict === "pass" ? "is-success" : ""}`}>{verdict}</span>}
            </span>
            <span className="block truncate text-xs">
              {date} · {d("attempts", { n: done.length })}
            </span>
          </span>
        </span>
      )}
    </LinkCard>
  );
}

function ScheduleBody({ items }: { items: Dashboard["upcoming_schedule"] }) {
  const { d, locale, intl } = useDT();
  if (!items.length) return <InlineNote icon={CalendarDays}>{d("noSchedule")}</InlineNote>;
  const day = new Intl.DateTimeFormat(intl, { weekday: "short", timeZone: "UTC" });
  return (
    <ul className="manabi-home-schedule">
      {items.slice(0, 3).map((s) => (
        <li key={s.id}>
          <span className="manabi-home-date">
            <span>{day.format(new Date(`${s.scheduled_for}T00:00:00Z`))}</span>
            <b>{Number(s.scheduled_for.slice(8, 10))}</b>
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm text-[var(--md-ink)]">{localizeTitle(s.title)}</span>
            <span className="block truncate text-xs">{planKindName(s.kind, locale)}</span>
          </span>
        </li>
      ))}
      {items.length > 3 && <li className="text-xs">{d("moreItems", { n: items.length - 3 })}</li>}
    </ul>
  );
}

function DashboardSkeleton() {
  const { d } = useDT();
  return (
    <div className="manabi-home-stack" aria-busy="true" aria-label={d("loading")}>
      <div className="manabi-home-hero">
        <SkeletonBlock className="h-24 w-full max-w-md rounded-2xl" />
      </div>
      <div className="manabi-home-kpis">
        {Array.from({ length: 4 }).map((_, i) => (
          <SkeletonBlock key={i} className="h-[6.5rem] rounded-2xl" />
        ))}
      </div>
      <div className="manabi-home-analytics">
        <SkeletonBlock className="h-72 rounded-2xl" />
        <SkeletonBlock className="h-72 rounded-2xl" />
      </div>
    </div>
  );
}
