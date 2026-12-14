"use client";

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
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
      <ChartContainer config={config} className="h-56 w-full" aria-hidden>
        <BarChart data={rows} margin={{ left: -16, right: 4, top: 8 }} barCategoryGap="28%">
          <defs>
            {/* Gradasi vertikal lembut seperti warna daun momiji dan ginkgo */}
            <linearGradient id="momiji-correct" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--series-correct-soft)" />
              <stop offset="100%" stopColor="var(--series-correct)" />
            </linearGradient>
            <linearGradient id="momiji-incorrect" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--series-incorrect-soft)" />
              <stop offset="100%" stopColor="var(--series-incorrect)" />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="rgb(184 71 63 / 0.14)" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} />
          <ChartTooltip
            cursor={{ fill: "var(--muted)", opacity: 0.6 }}
            content={<ChartTooltipContent labelFormatter={(_, p) => p?.[0]?.payload?.full ?? ""} />}
          />
          <ChartLegend content={<ChartLegendContent />} />
          <Bar dataKey="correct" stackId="a" fill="url(#momiji-correct)" radius={[0, 0, 6, 6]} stroke="var(--card)" strokeWidth={2} />
          <Bar dataKey="incorrect" stackId="a" fill="url(#momiji-incorrect)" radius={[8, 8, 0, 0]} stroke="var(--card)" strokeWidth={2} />
        </BarChart>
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
