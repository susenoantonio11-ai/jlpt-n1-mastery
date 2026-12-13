"use client";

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
import { CATEGORY_LABEL, MODE_LABEL, PLAN_KIND_LABEL } from "@/lib/labels";
import { dashboardSchema, type Dashboard } from "@/lib/schemas";
import { CategoryPerformance } from "./category-performance";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { StatCard } from "./stat-card";
import { WeeklyActivityChart } from "./weekly-activity-chart";

const timeFmt = (tz: string) =>
  new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: tz,
  });
const dateFmt = new Intl.DateTimeFormat("id-ID", {
  weekday: "long",
  day: "numeric",
  month: "long",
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
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api("/dashboard/summary", dashboardSchema));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat dashboard");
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
  if (error && !data)
    return (
      <Alert variant="destructive" className="max-w-xl">
        <AlertCircle />
        <AlertTitle>Dashboard gagal dimuat</AlertTitle>
        <AlertDescription>
          <p>{error}</p>
          <Button
            size="sm"
            variant="outline"
            className="mt-2"
            onClick={() => void load()}
          >
            Coba lagi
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
              ? "Belum ada aktivitas belajar. Statistik akan muncul setelah kamu mulai menjawab soal."
              : `Kamu sudah menjawab ${target.answered_today} dari ${target.target} soal target hari ini.`
          }
          actions={
            <Button
              variant="outline"
              size="sm"
              onClick={() => void load()}
              disabled={loading}
              aria-label="Muat ulang"
              className="border-primary/30 text-primary hover:bg-card hover:text-primary rounded-xl bg-white/75 font-semibold dark:bg-[#24181c]/80"
            >
              <RefreshCw
                className={loading ? "size-4 animate-spin" : "size-4"}
              />{" "}
              Muat ulang
            </Button>
          }
        />
      </div>

      <section
        aria-label="Ringkasan"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        <StatCard
          label="Progres bank soal"
          icon={Library}
          value={`${totals.progress_pct.toFixed(0)}%`}
          sub={`${totals.questions_completed} dari ${totals.questions_available} soal pernah dikerjakan`}
        >
          <Progress
            value={totals.progress_pct}
            aria-label="Progres bank soal"
            className="mt-1 h-1.5"
          />
        </StatCard>
        <StatCard
          label="Akurasi keseluruhan"
          icon={CheckCircle2}
          value={
            totals.accuracy_pct === null
              ? "–"
              : `${totals.accuracy_pct.toFixed(1)}%`
          }
          sub={
            isEmpty
              ? "Belum ada jawaban"
              : `${totals.correct_answers} benar dari ${totals.total_answers} jawaban`
          }
        />
        <StatCard
          label="Streak belajar"
          icon={Flame}
          value={`${streak.current_days} hari`}
          sub={
            streak.current_days > 0 && !streak.studied_today
              ? "Belum belajar hari ini. Jawab satu soal untuk menjaga streak."
              : `Rekor terpanjang ${streak.longest_days} hari`
          }
        />
        <StatCard
          label="Target harian"
          icon={Target}
          value={`${target.answered_today}/${target.target}`}
          sub={
            target.pct >= 100
              ? "Target hari ini tercapai"
              : `${target.target - target.answered_today} soal lagi`
          }
        >
          <Progress
            value={target.pct}
            aria-label="Target harian"
            className="mt-1 h-1.5"
          />
        </StatCard>
      </section>

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <Card className="min-w-0 lg:col-span-3">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <BarChart3 className="text-primary size-[18px]" aria-hidden />{" "}
              Aktivitas mingguan
            </CardTitle>
            <CardDescription>
              Jumlah jawaban benar dan salah, 7 hari terakhir ({data.timezone})
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isEmpty ? (
              <EmptyNote text="Grafik muncul setelah ada jawaban." />
            ) : (
              <WeeklyActivityChart data={data.weekly_activity} />
            )}
          </CardContent>
        </Card>
        <Card className="min-w-0 lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Award className="text-primary size-[18px]" aria-hidden />{" "}
              Performa per kategori
            </CardTitle>
            <CardDescription>
              Akurasi berdasarkan seluruh jawaban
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
              Grammar terlemah
            </CardTitle>
            <CardDescription>
              Hanya pola dengan minimal{" "}
              {data.recommendations.min_attempts_required} percobaan
            </CardDescription>
          </CardHeader>
          <CardContent>
            {data.weakest_grammar.length === 0 ? (
              <EmptyNote text="Belum cukup data untuk menilai pola grammar." />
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
              Rekomendasi latihan
            </CardTitle>
            <CardDescription>Berdasarkan data performa kamu</CardDescription>
            <CardAction>
              <Badge
                variant="outline"
                className="border-primary/30 text-primary rounded-full"
                title="Aturan berbasis data, bukan output LLM"
              >
                Berbasis data
              </Badge>
            </CardAction>
          </CardHeader>
          <CardContent>
            {data.recommendations.status === "insufficient_data" ? (
              <EmptyNote
                text={`Rekomendasi muncul setelah ada pola grammar dengan minimal ${data.recommendations.min_attempts_required} percobaan dan akurasi di bawah 70%.`}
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
                        {CATEGORY_LABEL[r.category].id}
                      </span>
                    </div>
                    <p className="jp truncate text-sm" lang="ja">
                      {r.stem_excerpt}
                    </p>
                    <p className="text-muted-foreground mt-1 text-xs">
                      {r.reason}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-muted-foreground mt-3 text-xs">
              Latih langsung di{" "}
              <Link
                href="/practice"
                className="text-primary font-medium underline-offset-4 hover:underline"
              >
                Practice Center
              </Link>
              .
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CalendarDays className="text-primary size-[18px]" aria-hidden />{" "}
              Jadwal belajar
            </CardTitle>
            <CardDescription>7 hari ke depan</CardDescription>
          </CardHeader>
          <CardContent>
            {data.upcoming_schedule.length === 0 ? (
              <EmptyNote>
                Belum ada rencana belajar. Buat rencana di{" "}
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
                        {dateFmt
                          .format(new Date(`${s.scheduled_for}T00:00:00Z`))
                          .split(",")[0]
                          .slice(0, 3)}
                      </span>
                      <span className="text-sm font-semibold tabular-nums">
                        {Number(s.scheduled_for.slice(8, 10))}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm leading-snug">{s.title}</p>
                      <p className="text-muted-foreground text-xs">
                        {PLAN_KIND_LABEL[s.kind] ?? s.kind}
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
            Aktivitas terbaru
          </CardTitle>
          <CardDescription>Jawaban terakhir kamu</CardDescription>
        </CardHeader>
        <CardContent>
          {data.recent_activity.length === 0 ? (
            <EmptyNote text="Belum ada aktivitas." />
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
                      aria-label="Benar"
                    />
                  ) : (
                    <XCircle
                      className="text-destructive size-4 shrink-0"
                      aria-label="Salah"
                    />
                  )}
                  <Badge variant="secondary" className="font-mono text-[10px]">
                    {a.question_code}
                  </Badge>
                  <p className="jp min-w-0 flex-1 truncate text-sm" lang="ja">
                    {a.stem_excerpt}
                  </p>
                  <span className="text-muted-foreground hidden text-xs md:inline">
                    {CATEGORY_LABEL[a.category].id} ·{" "}
                    {MODE_LABEL[a.mode] ?? a.mode}
                  </span>
                  <time
                    className="text-muted-foreground text-xs tabular-nums"
                    dateTime={a.answered_at}
                  >
                    {timeFmt(data.timezone).format(new Date(a.answered_at))}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {isEmpty && (
        <p className="text-muted-foreground text-sm">
          Bank soal saat ini berisi {totals.questions_available} soal. Lihat
          atau tambah soal di{" "}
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
  return (
    <div
      className="flex flex-col gap-6"
      aria-busy="true"
      aria-label="Memuat dashboard"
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
