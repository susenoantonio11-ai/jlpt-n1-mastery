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

const config = {
  correct: { label: "Benar", color: "var(--series-correct)" },
  incorrect: { label: "Salah", color: "var(--series-incorrect)" },
} satisfies ChartConfig;

const dayFmt = new Intl.DateTimeFormat("id-ID", { weekday: "short", timeZone: "UTC" });
const fullFmt = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });

export function WeeklyActivityChart({ data }: { data: Dashboard["weekly_activity"] }) {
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
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} />
          <ChartTooltip
            cursor={{ fill: "var(--muted)", opacity: 0.6 }}
            content={<ChartTooltipContent labelFormatter={(_, p) => p?.[0]?.payload?.full ?? ""} />}
          />
          <ChartLegend content={<ChartLegendContent />} />
          <Bar dataKey="correct" stackId="a" fill="var(--color-correct)" stroke="var(--card)" strokeWidth={2} />
          <Bar dataKey="incorrect" stackId="a" fill="var(--color-incorrect)" radius={[4, 4, 0, 0]} stroke="var(--card)" strokeWidth={2} />
        </BarChart>
      </ChartContainer>
      {/* Tampilan tabel untuk pembaca layar */}
      <table className="sr-only">
        <caption>Aktivitas 7 hari terakhir</caption>
        <thead>
          <tr>
            <th>Tanggal</th>
            <th>Benar</th>
            <th>Salah</th>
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
