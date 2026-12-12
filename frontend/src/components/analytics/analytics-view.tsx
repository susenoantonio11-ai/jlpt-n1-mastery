"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  XAxis,
  YAxis,
} from "recharts";
import { Lightbulb, RotateCcw } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { analyticsSchema, type Analytics } from "@/lib/analytics-schemas";
import { CATEGORY_LABEL } from "@/lib/labels";

const RANGES = [
  { days: 7, label: "7 hari" },
  { days: 30, label: "30 hari" },
  { days: 90, label: "90 hari" },
  { days: 365, label: "1 tahun" },
];
const short = new Intl.DateTimeFormat("id-ID", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const fmt = (d: string) => short.format(new Date(`${d}T00:00:00Z`));

const activityConfig = {
  correct: { label: "Benar", color: "var(--series-correct)" },
  incorrect: { label: "Salah", color: "var(--series-incorrect)" },
} satisfies ChartConfig;
const accConfig = {
  accuracy: { label: "Akurasi (%)", color: "var(--series-correct)" },
} satisfies ChartConfig;
const dueConfig = {
  due: { label: "Jatuh tempo", color: "var(--chart-2)" },
} satisfies ChartConfig;

export function AnalyticsView() {
  const [range, setRange] = useState(30);
  const [a, setA] = useState<Analytics | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api(`/analytics?range_days=${range}`, analyticsSchema)
      .then((r) => {
        setA(r);
        setError(null);
      })
      .catch((e) =>
        setError(e instanceof Error ? e.message : "Gagal memuat analitik"),
      );
  }, [range]);

  // Rentang panjang dipadatkan per minggu agar grafik tetap terbaca
  const series = a ? (a.range_days > 31 ? a.weekly : a.daily) : [];
  const rows = series.map((d) => ({
    label: fmt(d.date),
    correct: d.correct,
    incorrect: d.answered - d.correct,
  }));
  const accRows = (a?.weekly ?? [])
    .filter((w) => w.answered > 0)
    .map((w) => ({ label: fmt(w.date), accuracy: w.accuracy_pct }));

  return (
    <div>
      <PageHeader
        title="Analytics"
        description="Semua angka dihitung dari jawabanmu sendiri. Rekomendasi hanya muncul bila datanya cukup."
        actions={
          <div className="flex gap-1" role="group" aria-label="Rentang waktu">
            {RANGES.map((r) => (
              <Button
                key={r.days}
                size="sm"
                variant={range === r.days ? "default" : "outline"}
                aria-pressed={range === r.days}
                onClick={() => setRange(r.days)}
              >
                {r.label}
              </Button>
            ))}
          </div>
        }
      />
      {error && (
        <Alert variant="destructive" className="mb-4">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {!a ? (
        <Skeleton className="h-96 w-full" />
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi
              label="Jawaban"
              value={a.total_answered.toLocaleString("id-ID")}
            />
            <Kpi
              label="Akurasi"
              value={
                a.accuracy_pct === null ? "Belum ada" : `${a.accuracy_pct}%`
              }
            />
            <Kpi
              label="Hari aktif"
              value={`${a.active_days} dari ${a.range_days}`}
            />
            <Kpi label="Review jatuh tempo" value={String(a.srs.due_now)} />
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <Lightbulb className="size-4" /> Rekomendasi
              </CardTitle>
            </CardHeader>
            <CardContent>
              {a.insights_status === "insufficient_data" ? (
                <p
                  className="text-muted-foreground text-sm"
                  data-testid="insights-empty"
                >
                  Butuh minimal {a.min_answers_for_insights} jawaban dalam
                  rentang ini sebelum rekomendasi dibuat. Saat ini{" "}
                  {a.total_answered}.
                </p>
              ) : a.insights.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  Tidak ada pola menonjol yang perlu ditindaklanjuti. Lanjutkan
                  jadwalmu.
                </p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {a.insights.map((i) => (
                    <li key={i.kind}>
                      <p className="font-medium">{i.text}</p>
                      <p className="text-muted-foreground text-xs">
                        Dasar data: {i.evidence}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  Aktivitas {a.range_days > 31 ? "per minggu" : "harian"}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ChartContainer config={activityConfig} className="h-56 w-full">
                  <BarChart
                    data={rows}
                    margin={{ left: -16, right: 4, top: 8 }}
                  >
                    <CartesianGrid vertical={false} strokeDasharray="3 3" />
                    <XAxis
                      dataKey="label"
                      tickLine={false}
                      axisLine={false}
                      tickMargin={8}
                      minTickGap={16}
                    />
                    <YAxis
                      allowDecimals={false}
                      tickLine={false}
                      axisLine={false}
                      width={40}
                    />
                    <ChartTooltip
                      cursor={{ fill: "var(--muted)", opacity: 0.6 }}
                      content={<ChartTooltipContent />}
                    />
                    <ChartLegend content={<ChartLegendContent />} />
                    <Bar
                      dataKey="correct"
                      stackId="a"
                      fill="var(--color-correct)"
                    />
                    <Bar
                      dataKey="incorrect"
                      stackId="a"
                      fill="var(--color-incorrect)"
                      radius={[3, 3, 0, 0]}
                    />
                  </BarChart>
                </ChartContainer>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Akurasi per minggu</CardTitle>
                <CardDescription>
                  Hanya minggu yang ada jawabannya.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {accRows.length < 2 ? (
                  <p className="text-muted-foreground text-sm">
                    Butuh data minimal dua minggu untuk melihat tren.
                  </p>
                ) : (
                  <ChartContainer config={accConfig} className="h-56 w-full">
                    <LineChart
                      data={accRows}
                      margin={{ left: -16, right: 8, top: 8 }}
                    >
                      <CartesianGrid vertical={false} strokeDasharray="3 3" />
                      <XAxis
                        dataKey="label"
                        tickLine={false}
                        axisLine={false}
                        tickMargin={8}
                      />
                      <YAxis
                        domain={[0, 100]}
                        tickLine={false}
                        axisLine={false}
                        width={48}
                      />
                      <ChartTooltip content={<ChartTooltipContent />} />
                      <Line
                        isAnimationActive={false}
                        dataKey="accuracy"
                        stroke="var(--color-accuracy)"
                        strokeWidth={2}
                        dot={{ r: 3 }}
                      />
                    </LineChart>
                  </ChartContainer>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Per kategori</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                {a.categories.map((c) => (
                  <div key={c.category}>
                    <div className="flex justify-between gap-2">
                      <span>
                        {CATEGORY_LABEL[c.category].id}{" "}
                        <span className="text-muted-foreground">
                          {CATEGORY_LABEL[c.category].ja}
                        </span>
                      </span>
                      <span className="text-muted-foreground tabular-nums">
                        {c.answered
                          ? `${c.accuracy_pct}% dari ${c.answered}`
                          : "belum dijawab"}
                        {c.avg_time_s !== null && ` · ${c.avg_time_s} dtk/soal`}
                      </span>
                    </div>
                    <Progress
                      value={c.accuracy_pct ?? 0}
                      className="mt-1"
                      aria-label={`Akurasi ${CATEGORY_LABEL[c.category].id}`}
                    />
                  </div>
                ))}
                <div className="border-t pt-3">
                  <p className="mb-1 font-medium">Per tingkat kesulitan</p>
                  <div className="grid grid-cols-5 gap-2 text-center">
                    {a.difficulties.map((d) => (
                      <div key={d.difficulty} className="rounded-md border p-2">
                        <p className="text-muted-foreground text-xs">
                          Level {d.difficulty}
                        </p>
                        <p className="font-semibold tabular-nums">
                          {d.accuracy_pct === null
                            ? "-"
                            : `${Math.round(d.accuracy_pct)}%`}
                        </p>
                        <p className="text-muted-foreground text-[11px]">
                          {d.answered} jwb
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  Spaced repetition (SM-2)
                </CardTitle>
                <CardDescription>
                  {a.srs.tracked} soal dilacak: {a.srs.new} belum dikuasai,{" "}
                  {a.srs.young} sedang dipelajari, {a.srs.mature} matang
                  (interval 21 hari atau lebih).
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <ChartContainer config={dueConfig} className="h-44 w-full">
                  <BarChart
                    data={a.srs.forecast.map((f) => ({
                      label: fmt(f.date),
                      due: f.answered,
                    }))}
                    margin={{ left: -16, right: 4, top: 8 }}
                  >
                    <CartesianGrid vertical={false} strokeDasharray="3 3" />
                    <XAxis
                      dataKey="label"
                      tickLine={false}
                      axisLine={false}
                      tickMargin={8}
                      minTickGap={12}
                    />
                    <YAxis
                      allowDecimals={false}
                      tickLine={false}
                      axisLine={false}
                      width={40}
                    />
                    <ChartTooltip
                      cursor={{ fill: "var(--muted)", opacity: 0.6 }}
                      content={<ChartTooltipContent />}
                    />
                    <Bar
                      dataKey="due"
                      fill="var(--color-due)"
                      radius={[3, 3, 0, 0]}
                    />
                  </BarChart>
                </ChartContainer>
                <p className="text-muted-foreground text-xs">
                  Perkiraan jumlah review per hari selama 14 hari. Hari ini
                  sudah termasuk yang terlambat.
                </p>
                {a.srs.due_now > 0 ? (
                  <Button asChild size="sm">
                    <Link href="/practice?mode=review">
                      <RotateCcw /> Review {a.srs.due_now} soal sekarang
                    </Link>
                  </Button>
                ) : (
                  <p className="text-sm">
                    Tidak ada review yang jatuh tempo hari ini.
                  </p>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Penguasaan grammar</CardTitle>
                <CardDescription>
                  Pola dengan minimal 3 percobaan, dari yang paling lemah.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {a.grammar.length === 0 ? (
                  <p className="text-muted-foreground text-sm">
                    Belum ada pola grammar dengan data cukup. Pola tertaut ke
                    soal lewat penjelasan AI atau editor soal.
                  </p>
                ) : (
                  <ul className="divide-y text-sm">
                    {a.grammar.map((g) => (
                      <li
                        key={g.grammar_id}
                        className="flex items-center justify-between gap-2 py-2"
                      >
                        <Link
                          href={`/grammar/${g.grammar_id}`}
                          className="hover:underline"
                        >
                          <span lang="ja" className="font-medium">
                            {g.pattern}
                          </span>
                          {g.meaning_id && (
                            <span className="text-muted-foreground">
                              {" "}
                              · {g.meaning_id}
                            </span>
                          )}
                        </Link>
                        <span className="tabular-nums">
                          {Math.round(g.accuracy_pct)}%{" "}
                          <span className="text-muted-foreground">
                            ({g.correct}/{g.attempts})
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  Soal yang sering salah
                </CardTitle>
                <CardDescription>
                  Dijawab minimal 2 kali. Termasuk kosakata dan kanji yang
                  lemah.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {a.weak_questions.length === 0 ? (
                  <p className="text-muted-foreground text-sm">
                    Belum ada soal yang berulang kali salah.
                  </p>
                ) : (
                  <ul className="divide-y text-sm" data-testid="weak-questions">
                    {a.weak_questions.map((q) => (
                      <li
                        key={q.question_id}
                        className="flex items-center justify-between gap-2 py-2"
                      >
                        <Link
                          href={`/questions/${q.question_id}`}
                          className="min-w-0 hover:underline"
                        >
                          <span className="text-muted-foreground mr-1 text-xs">
                            {CATEGORY_LABEL[q.category].ja}
                          </span>
                          <span lang="ja">{q.stem_excerpt}</span>
                        </Link>
                        <span className="shrink-0 tabular-nums">
                          {q.correct}/{q.attempts}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Riwayat mock exam</CardTitle>
              <CardDescription>
                Estimasi kasar dari persentase benar, bukan skor resmi JLPT.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {a.mocks.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  Belum ada mock exam yang selesai.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-muted-foreground text-left">
                        <th className="py-1 font-normal">Tanggal</th>
                        <th className="py-1 font-normal">Format</th>
                        <th className="py-1 text-right font-normal">Benar</th>
                        <th className="py-1 text-right font-normal">
                          Estimasi per bagian
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.mocks.map((m) => (
                        <tr key={m.session_id} className="border-t">
                          <td className="py-1.5">
                            <Link
                              href={`/practice/session/${m.session_id}`}
                              className="hover:underline"
                            >
                              {new Date(m.submitted_at).toLocaleDateString(
                                "id-ID",
                              )}
                            </Link>
                          </td>
                          <td className="py-1.5">{m.title}</td>
                          <td className="py-1.5 text-right tabular-nums">
                            {m.correct}/{m.total}
                          </td>
                          <td className="py-1.5 text-right tabular-nums">
                            {m.sections
                              .map(
                                (s) =>
                                  `${String(s.section)} ${String(s.scaled_estimate)}`,
                              )
                              .join(" · ") || "-"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardContent className="py-4">
        <p className="text-muted-foreground text-xs">{label}</p>
        <p className="text-2xl font-semibold tabular-nums">{value}</p>
      </CardContent>
    </Card>
  );
}
