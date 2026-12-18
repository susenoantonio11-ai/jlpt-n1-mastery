"use client";

import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart";
import type { Dashboard } from "@/lib/schemas";
import { INTL_LOCALE, useI18n } from "@/lib/i18n/auth-i18n";

export function WeeklyActivityChart({ data }: { data: Dashboard["weekly_activity"] }) {
  const { t, locale } = useI18n();
  const intl = INTL_LOCALE[locale];
  const config = {
    correct: { label: t("dash.correct"), color: "var(--series-correct)" },
    incorrect: { label: t("dash.incorrect"), color: "var(--series-incorrect)" },
  } satisfies ChartConfig;
  const dayFmt = new Intl.DateTimeFormat(intl, { weekday: "short", timeZone: "UTC" });
  const fullFmt = new Intl.DateTimeFormat(intl, { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });
  const rows = data.map((d) => ({
    date: d.date,
    label: dayFmt.format(new Date(`${d.date}T00:00:00Z`)),
    full: fullFmt.format(new Date(`${d.date}T00:00:00Z`)),
    correct: d.correct,
    incorrect: d.answered - d.correct,
  }));

  return (
    <>
      {/* Desain Dashboard Momiji: grafik garis dengan titik, tetap tampil (garis nol) sebelum ada jawaban */}
      <ChartContainer config={config} className="h-56 w-full" aria-hidden>
        <LineChart data={rows} margin={{ left: -16, right: 12, top: 10, bottom: 0 }}>
          <CartesianGrid strokeDasharray="0" stroke="var(--md-border-soft, #eee)" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} domain={[0, (max: number) => Math.max(10, Math.ceil(max / 10) * 10)]} />
          <ChartTooltip cursor={{ stroke: "var(--series-correct)", strokeOpacity: 0.25 }} content={<ChartTooltipContent labelFormatter={(_, p) => p?.[0]?.payload?.full ?? ""} />} />
          <ChartLegend content={<ChartLegendContent />} />
          <Line dataKey="correct" type="monotone" stroke="var(--series-correct)" strokeWidth={2.25} dot={{ r: 4, strokeWidth: 2, fill: "var(--md-surface, #fff)" }} activeDot={{ r: 5 }} />
          <Line dataKey="incorrect" type="monotone" stroke="var(--series-incorrect)" strokeWidth={2.25} dot={{ r: 4, strokeWidth: 2, fill: "var(--md-surface, #fff)" }} activeDot={{ r: 5 }} />
        </LineChart>
      </ChartContainer>
      {/* Tampilan tabel untuk pembaca layar */}
      <table className="sr-only">
        <caption>{t("dash.chartCaption")}</caption>
        <thead>
          <tr>
            <th>{t("dash.date")}</th>
            <th>{t("dash.correct")}</th>
            <th>{t("dash.incorrect")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.date}>
              <td>{r.full}</td>
              <td>{r.correct}</td>
              <td>{r.incorrect}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
