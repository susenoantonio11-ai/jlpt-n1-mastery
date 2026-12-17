"use client";

import { localizeReason, localizeTitle } from "@/lib/i18n/server-text";
import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  AlertCircle,
  Award,
  BarChart3,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Flame,
  GraduationCap,
  Library,
  RefreshCw,
  Sparkles,
  Target,
  XCircle,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { categoryName, modeName, planKindName } from "@/lib/labels";
import { INTL_LOCALE, useI18n, type I18nKey, type TVars } from "@/lib/i18n/auth-i18n";
import { dashboardSchema, type Dashboard } from "@/lib/schemas";
import { CategoryPerformance } from "./category-performance";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { StatCard } from "./stat-card";
import { WeeklyActivityChart } from "./weekly-activity-chart";

function useDT() {
  const { t, locale } = useI18n();
  return { t, d: (k: string, v?: TVars) => t(`dash.${k}` as I18nKey, v), locale, intl: INTL_LOCALE[locale] };
}

const timeFmt = (tz: string, intl: string) =>
  new Intl.DateTimeFormat(intl, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: tz,
  });
const dateFmt = (intl: string) =>
  new Intl.DateTimeFormat(intl, {
    weekday: "short",
    timeZone: "UTC",
  });

function greeting(tz: string) {
  const h = Number(
    new Intl.DateTimeFormat("en-GB", {
      hour: "numeric",
      hour12: false,
      timeZone: tz,
    }).format(new Date()),
  );
  // Sapaan Jepang sesuai jam di zona waktu user: pagi, siang/sore, malam.
  if (h >= 4 && h < 11) return "おはようございます";
  if (h >= 11 && h < 18) return "こんにちは";
  return "こんばんは";
}

export function DashboardView() {
  const { t, d, locale, intl } = useDT();
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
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

  if (loading && !data)
    return (
      <>
        <SceneBackdrop theme="four-seasons" />
        <DashboardSkeleton />
      </>
    );
  if (error !== null && !data)
    return (
      <Alert variant="destructive" className="max-w-xl">
        <AlertCircle />
        <AlertTitle>{d("loadFailTitle")}</AlertTitle>
        <AlertDescription>
          <p>{error || d("loadFail")}</p>
          <Button
            size="sm"
            variant="outline"
            className="mt-2"
            onClick={() => void load()}
          >
            {d("retry")}
          </Button>
        </AlertDescription>
      </Alert>
    );
  if (!data) return null;

  const { totals, streak, daily_target: target } = data;
  const isEmpty = totals.total_answers === 0;

  return (
    <div className="manabi-dash manabi-glass flex flex-col gap-6">
      <SceneBackdrop theme="four-seasons" />
      <div className="manabi-dash-hero [&>*]:w-full">
        <PageHeader
          accent
          title={
            <>
              <span
                lang="ja"
                className="font-serif-jp"
                data-testid="greeting-ja"
              >
                {greeting(data.timezone)}
              </span>
              、{data.display_name}
              <span
                lang="ja"
                className="font-serif-jp"
                data-testid="greeting-san"
              >
                {" "}
                さん
              </span>
            </>
          }
          description={
            isEmpty
              ? d("emptyDesc")
              : d("todayDesc", { done: target.answered_today, target: target.target })
          }
          actions={
            <Button
              variant="outline"
              size="sm"
              onClick={() => void load()}
              disabled={loading}
              aria-label={d("reload")}
              className="border-primary/30 text-primary hover:bg-card hover:text-primary rounded-xl bg-white/75 font-semibold dark:bg-[#24181c]/80"
            >
              <RefreshCw
                className={loading ? "size-4 animate-spin" : "size-4"}
              />{" "}
              {d("reload")}
            </Button>
          }
        />
      </div>

      <section
        aria-label={d("summary")}
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        <StatCard
          label={d("bankProgress")}
          icon={Library}
          value={`${totals.progress_pct.toFixed(0)}%`}
          sub={d("bankProgressSub", { done: totals.questions_completed, total: totals.questions_available })}
        >
          <Progress
            value={totals.progress_pct}
            aria-label={d("bankProgress")}
            className="mt-1 h-1.5"
          />
        </StatCard>
        <StatCard
          label={d("accuracy")}
          icon={CheckCircle2}
          value={
            totals.accuracy_pct === null
              ? "–"
              : `${totals.accuracy_pct.toFixed(1)}%`
          }
          sub={
            isEmpty
              ? d("noAnswers")
              : d("accuracySub", { correct: totals.correct_answers, total: totals.total_answers })
          }
        />
        <StatCard
          label={d("streak")}
          icon={Flame}
          value={d("days", { n: streak.current_days })}
          sub={
            streak.current_days > 0 && !streak.studied_today
              ? d("streakKeep")
              : d("streakLongest", { n: streak.longest_days })
          }
        />
        <StatCard
          label={d("dailyTarget")}
          icon={Target}
          value={`${target.answered_today}/${target.target}`}
          sub={
            target.pct >= 100
              ? d("targetDone")
              : d("targetLeft", { n: target.target - target.answered_today })
          }
        >
          <Progress
            value={target.pct}
            aria-label={d("dailyTarget")}
            className="mt-1 h-1.5"
          />
        </StatCard>
      </section>

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <Card className="min-w-0 lg:col-span-3">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BarChart3 className="text-primary size-[18px]" aria-hidden />{" "}
              {d("weekly")}
            </CardTitle>
            <CardDescription>
              {d("weeklyDesc", { tz: data.timezone })}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isEmpty ? (
              <EmptyNote text={d("chartEmpty")} />
            ) : (
              <WeeklyActivityChart data={data.weekly_activity} />
            )}
          </CardContent>
        </Card>
        <Card className="min-w-0 lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Award className="text-primary size-[18px]" aria-hidden />{" "}
              {d("byCategory")}
            </CardTitle>
            <CardDescription>
              {d("byCategoryDesc")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CategoryPerformance data={data.category_performance} />
          </CardContent>
        </Card>
      </section>

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <GraduationCap className="text-primary size-[18px]" aria-hidden />{" "}
              {d("weakGrammar")}
            </CardTitle>
            <CardDescription>
              {d("weakGrammarDesc", { n: data.recommendations.min_attempts_required })}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {data.weakest_grammar.length === 0 ? (
              <EmptyNote text={d("weakGrammarEmpty")} />
            ) : (
              <ul className="flex flex-col divide-y">
                {data.weakest_grammar.map((g) => (
                  <li
                    key={g.grammar_id}
                    className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="jp truncate font-medium" lang="ja">
                        {g.pattern}
                      </p>
                      <p className="text-muted-foreground truncate text-xs">
                        {g.meaning_id}
                      </p>
                    </div>
                    <div className="text-right text-sm tabular-nums">
                      <p className="font-semibold">
                        {g.accuracy_pct.toFixed(0)}%
                      </p>
                      <p className="text-muted-foreground text-xs">
                        {g.correct}/{g.attempts}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="text-primary size-[18px]" aria-hidden />{" "}
              {d("recs")}
            </CardTitle>
            <CardDescription>{d("recsDesc")}</CardDescription>
            <CardAction>
              <Badge
                variant="outline"
                className="border-primary/30 text-primary rounded-full"
                title={d("recsBadgeTitle")}
              >
                {d("recsBadge")}
              </Badge>
            </CardAction>
          </CardHeader>
          <CardContent>
            {data.recommendations.status === "insufficient_data" ? (
              <EmptyNote
                text={d("recsEmpty", { n: data.recommendations.min_attempts_required })}
              />
            ) : (
              <ul className="flex flex-col gap-3">
                {data.recommendations.items.map((r) => (
                  <li key={r.question_id} className="rounded-md border p-3">
                    <div className="mb-1 flex items-center gap-2">
                      <Badge
                        variant="secondary"
                        className="font-mono text-[10px]"
                      >
                        {r.code}
                      </Badge>
                      <span className="text-muted-foreground text-xs">
                        {categoryName(r.category, locale)}
                      </span>
                    </div>
                    <p className="jp truncate text-sm" lang="ja">
                      {r.stem_excerpt}
                    </p>
                    <p className="text-muted-foreground mt-1 text-xs">
                      {localizeReason(r.reason)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-muted-foreground mt-3 text-xs">
              {d("practiceAt")}{" "}
              <Link
                href="/practice"
                className="text-primary font-medium underline-offset-4 hover:underline"
              >
                {t("nav.item.learning")}
              </Link>
              .
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CalendarDays className="text-primary size-[18px]" aria-hidden />{" "}
              {d("schedule")}
            </CardTitle>
            <CardDescription>{d("next7")}</CardDescription>
          </CardHeader>
          <CardContent>
            {data.upcoming_schedule.length === 0 ? (
              <EmptyNote>
                {d("noPlan")}{" "}
                <Link
                  href="/planner"
                  className="text-primary font-medium underline-offset-4 hover:underline"
                >
                  Study Planner
                </Link>
                .
              </EmptyNote>
            ) : (
              <ul className="flex flex-col gap-3">
                {data.upcoming_schedule.map((s) => (
                  <li key={s.id} className="flex gap-3">
                    <div className="bg-accent text-accent-foreground flex w-12 shrink-0 flex-col items-center justify-center rounded-md py-1 text-center">
                      <span className="text-[10px] uppercase">
                        {dateFmt(intl).format(new Date(`${s.scheduled_for}T00:00:00Z`))}
                      </span>
                      <span className="text-sm font-semibold tabular-nums">
                        {Number(s.scheduled_for.slice(8, 10))}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm leading-snug">{localizeTitle(s.title)}</p>
                      <p className="text-muted-foreground text-xs">
                        {planKindName(s.kind, locale)}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Clock3 className="text-primary size-[18px]" aria-hidden />{" "}
            {d("recent")}
          </CardTitle>
          <CardDescription>{d("recentDesc")}</CardDescription>
        </CardHeader>
        <CardContent>
          {data.recent_activity.length === 0 ? (
            <EmptyNote text={d("noActivity")} />
          ) : (
            <ul className="flex flex-col divide-y">
              {data.recent_activity.map((a, i) => (
                <li
                  key={`${a.answered_at}-${i}`}
                  className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0"
                >
                  {a.is_correct ? (
                    <CheckCircle2
                      className="text-success size-4 shrink-0"
                      aria-label={d("correct")}
                    />
                  ) : (
                    <XCircle
                      className="text-destructive size-4 shrink-0"
                      aria-label={d("incorrect")}
                    />
                  )}
                  <Badge variant="secondary" className="font-mono text-[10px]">
                    {a.question_code}
                  </Badge>
                  <p className="jp min-w-0 flex-1 truncate text-sm" lang="ja">
                    {a.stem_excerpt}
                  </p>
                  <span className="text-muted-foreground hidden text-xs md:inline">
                    {categoryName(a.category, locale)} ·{" "}
                    {modeName(a.mode, locale)}
                  </span>
                  <time
                    className="text-muted-foreground text-xs tabular-nums"
                    dateTime={a.answered_at}
                  >
                    {timeFmt(data.timezone, intl).format(new Date(a.answered_at))}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {isEmpty && (
        <p className="text-muted-foreground text-sm">
          {d("bankNote", { n: totals.questions_available })}{" "}
          <Link
            href="/questions"
            className="text-primary underline-offset-4 hover:underline"
          >
            Question Bank
          </Link>
          .
        </p>
      )}
    </div>
  );
}

function EmptyNote({
  text,
  children,
}: {
  text?: string;
  children?: ReactNode;
}) {
  return (
    <p className="text-muted-foreground rounded-xl border border-dashed border-[rgb(128_112_130/0.28)] bg-white/35 p-4 text-center text-sm leading-relaxed dark:bg-white/5">
      {children ?? text}
    </p>
  );
}

function DashboardSkeleton() {
  const { d } = useDT();
  return (
    <div
      className="flex flex-col gap-6"
      aria-busy="true"
      aria-label={d("loading")}
    >
      <Skeleton className="h-8 w-72" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-32" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <Skeleton className="h-72 lg:col-span-3" />
        <Skeleton className="h-72 lg:col-span-2" />
      </div>
    </div>
  );
}
