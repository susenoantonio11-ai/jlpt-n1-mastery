"use client";

import { localizeTitle } from "@/lib/i18n/server-text";
import Link from "next/link";
import { CheckCircle2, ChevronLeft, ChevronRight, Circle, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { type PlanItem, addDays, dowShort, fmtDate, hhmm, kindStyle, minutesOfDay, weekStartOf } from "@/lib/planner-schemas";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/auth-i18n";

export type CalView = "day" | "week" | "month";

export function rangeFor(view: CalView, anchor: string): { start: string; days: number } {
  if (view === "day") return { start: anchor, days: 1 };
  if (view === "week") return { start: weekStartOf(anchor), days: 7 };
  const first = `${anchor.slice(0, 8)}01`;
  return { start: weekStartOf(first), days: 42 };
}

export function shiftAnchor(view: CalView, anchor: string, dir: -1 | 1): string {
  if (view === "day") return addDays(anchor, dir);
  if (view === "week") return addDays(anchor, 7 * dir);
  const d = new Date(`${anchor.slice(0, 8)}01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + dir);
  return d.toISOString().slice(0, 10);
}

export function rangeLabel(view: CalView, anchor: string): string {
  if (view === "day") return fmtDate(anchor, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  if (view === "month") return fmtDate(`${anchor.slice(0, 8)}01`, { month: "long", year: "numeric" });
  const s = weekStartOf(anchor);
  const e = addDays(s, 6);
  return `${fmtDate(s, { day: "numeric", month: "short" })} – ${fmtDate(e, { day: "numeric", month: "short", year: "numeric" })}`;
}

export function CalendarToolbar({
  view,
  anchor,
  onView,
  onAnchor,
  today,
}: {
  view: CalView;
  anchor: string;
  onView: (v: CalView) => void;
  onAnchor: (a: string) => void;
  today: string;
}) {
  const { t: tx } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div role="radiogroup" aria-label={tx("plan.tampilan_kalender")} className="flex rounded-full border bg-white/80 p-0.5 dark:bg-white/5">
        {(
          [
            ["day", tx("plan.hari")],
            ["week", tx("plan.minggu2")],
            ["month", tx("plan.bulan")],
          ] as const
        ).map(([v, l]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={view === v}
            onClick={() => onView(v)}
            className={cn(
              "rounded-full px-3 py-1 text-xs font-semibold transition-colors",
              view === v ? "vk-red text-white" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {l}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-1">
        <Button size="icon" variant="ghost" className="size-8 rounded-full" aria-label={tx("plan.sebelumnya")} onClick={() => onAnchor(shiftAnchor(view, anchor, -1))}>
          <ChevronLeft />
        </Button>
        <span className="min-w-36 text-center text-sm font-semibold tabular-nums" data-testid="cal-range">
          {rangeLabel(view, anchor)}
        </span>
        <Button size="icon" variant="ghost" className="size-8 rounded-full" aria-label={tx("plan.berikutnya")} onClick={() => onAnchor(shiftAnchor(view, anchor, 1))}>
          <ChevronRight />
        </Button>
      </div>
      {anchor !== today && (
        <Button size="sm" variant="outline" className="h-8 rounded-full bg-white/80 text-xs" onClick={() => onAnchor(today)}>
          {tx("plan.hari_ini2")}
        </Button>
      )}
    </div>
  );
}

/** Kalender minggu dengan sumbu jam. Rentang jam menyesuaikan sesi yang ada (minimal 6 jam). */
export function WeekGrid({ items, start, today, compact = false }: { items: PlanItem[]; start: string; today: string; compact?: boolean }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const mins = items.flatMap((i) => [minutesOfDay(i.start_at), minutesOfDay(i.end_at) || 24 * 60]);
  let h0 = mins.length ? Math.floor(Math.min(...mins) / 60) : 7;
  let h1 = mins.length ? Math.ceil(Math.max(...mins) / 60) : 21;
  if (h1 - h0 < 6) {
    const pad = 6 - (h1 - h0);
    h0 = Math.max(0, h0 - Math.ceil(pad / 2));
    h1 = Math.min(24, h0 + 6);
  }
  const hourPx = compact ? 44 : 56;
  const hours = Array.from({ length: h1 - h0 }, (_, i) => h0 + i);
  return (
    <div className="overflow-x-auto" data-testid="planner-week">
      <div className="grid min-w-[640px] grid-cols-[44px_repeat(7,minmax(0,1fr))]">
        <div />
        {days.map((d) => (
          <div key={d} className={cn("rounded-t-xl px-1 py-1.5 text-center", d === today && "bg-[#fdeceb] dark:bg-[#e0505b]/15")}>
            <p className={cn("text-xs font-semibold", d === today ? "text-[#a3172a] dark:text-[#ffb3b9]" : "text-foreground")}>
              {dowShort((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7)}
            </p>
            <p className="text-muted-foreground text-[11px]">{fmtDate(d, { day: "numeric", month: "short" })}</p>
          </div>
        ))}
        <div className="relative" style={{ height: hours.length * hourPx }}>
          {hours.map((h, i) => (
            <span key={h} className="text-muted-foreground absolute right-2 -translate-y-1/2 text-[10px] tabular-nums" style={{ top: i * hourPx }}>
              {String(h).padStart(2, "0")}:00
            </span>
          ))}
        </div>
        {days.map((d) => (
          <div
            key={d}
            className={cn("relative border-l border-[#f1d6cb]/70 dark:border-white/10", d === today && "bg-[#fdeceb]/60 dark:bg-[#e0505b]/10")}
            style={{ height: hours.length * hourPx }}
          >
            {hours.map((h, i) => (
              <div key={h} className="absolute inset-x-0 border-t border-dashed border-[#f1d6cb]/60 dark:border-white/5" style={{ top: i * hourPx }} />
            ))}
            {items
              .filter((it) => it.scheduled_for === d)
              .map((it) => {
                const s = minutesOfDay(it.start_at) - h0 * 60;
                const st = kindStyle(it.kind);
                return (
                  <div
                    key={it.id}
                    title={`${localizeTitle(it.title)} ${hhmm(it.start_at)}–${hhmm(it.end_at)}`}
                    className={cn("absolute inset-x-1 overflow-hidden rounded-lg border px-1.5 py-1 text-[11px] leading-tight shadow-sm", st.chip, it.done && "opacity-60")}
                    style={{ top: (s / 60) * hourPx + 1, height: Math.max(22, (it.minutes / 60) * hourPx - 2) }}
                  >
                    <p className="flex items-center gap-1 truncate font-semibold">
                      {it.done && <CheckCircle2 className="size-3 shrink-0" />}
                      {st.label}
                    </p>
                    {(it.minutes / 60) * hourPx >= 34 && (
                      <p className="truncate opacity-80 tabular-nums">
                        {hhmm(it.start_at)}–{hhmm(it.end_at)}
                      </p>
                    )}
                  </div>
                );
              })}
          </div>
        ))}
      </div>
    </div>
  );
}

export function MonthGrid({
  items,
  start,
  month,
  today,
  onPick,
}: {
  items: PlanItem[];
  start: string;
  month: string;
  today: string;
  onPick: (d: string) => void;
}) {
  const { t: tx } = useI18n();
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  return (
    <div data-testid="planner-month">
      <div className="grid grid-cols-7 gap-1 pb-1">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => dowShort(i)).map((d) => (
          <p key={d} className="text-muted-foreground text-center text-xs font-semibold">
            {d}
          </p>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {days.map((d) => {
          const its = items.filter((i) => i.scheduled_for === d);
          const done = its.filter((i) => i.done).length;
          return (
            <button
              key={d}
              type="button"
              onClick={() => onPick(d)}
              aria-label={tx("plan.d_weekday_long_day_numeric", { d_weekday_long_day_numeric_month_long: fmtDate(d, { weekday: "long", day: "numeric", month: "long" }), length: its.length })}
              className={cn(
                "flex min-h-16 flex-col rounded-xl border bg-white/70 p-1.5 text-left transition-colors hover:bg-white sm:min-h-20 dark:bg-white/5",
                d.slice(0, 7) !== month.slice(0, 7) && "opacity-45",
                d === today && "border-[#bd252d]/50 ring-1 ring-[#bd252d]/30",
              )}
            >
              <span className={cn("text-xs font-semibold tabular-nums", d === today && "text-[#a3172a] dark:text-[#ffb3b9]")}>
                {Number(d.slice(8))}
              </span>
              <span className="mt-auto flex flex-wrap gap-0.5">
                {its.map((i) => (
                  <span key={i.id} className={cn("size-2 rounded-full", kindStyle(i.kind).dot, i.done && "opacity-40")} />
                ))}
              </span>
              {its.length > 0 && (
                <span className="text-muted-foreground mt-0.5 hidden text-[10px] sm:block">
                  {done}/{its.length} {tx("plan.selesai")}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function AgendaList({
  items,
  today,
  onToggle,
  empty,
}: {
  items: PlanItem[];
  today: string;
  onToggle: (i: PlanItem) => void;
  empty: string;
}) {
  const { t: tx } = useI18n();
  if (!items.length) return <p className="text-muted-foreground py-6 text-center text-sm">{empty}</p>;
  const next = items.find((i) => !i.done);
  return (
    <ul className="space-y-2" data-testid="agenda-list">
      {items.map((it) => {
        const st = kindStyle(it.kind);
        const active = next?.id === it.id && it.scheduled_for === today;
        return (
          <li
            key={it.id}
            className={cn(
              "flex items-center gap-3 rounded-2xl border bg-white/75 p-2.5 dark:bg-white/5",
              it.done && "bg-emerald-50/70 dark:bg-emerald-500/10",
              active && "border-[#f1c9c4] bg-[#fdeceb] dark:bg-[#e0505b]/15",
            )}
          >
            <button
              type="button"
              onClick={() => onToggle(it)}
              aria-label={it.manual_done ? tx("plan.batalkan_centang_title", { title: localizeTitle(it.title) }) : tx("plan.tandai_selesai_title", { title: localizeTitle(it.title) })}
              disabled={it.done && !it.manual_done}
              className="shrink-0 disabled:cursor-default"
            >
              {it.done ? <CheckCircle2 className="size-6 text-emerald-600" /> : <Circle className="text-muted-foreground size-6" />}
            </button>
            <div className="min-w-0 flex-1">
              <p className={cn("truncate text-sm font-semibold", it.done && "text-muted-foreground line-through")}>{localizeTitle(it.title)}</p>
              <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs tabular-nums">
                <span>
                  {hhmm(it.start_at)}–{hhmm(it.end_at)} ({it.minutes} {tx("plan.menit")}
                </span>
                <span className={cn("rounded-full border px-1.5 text-[10px] font-semibold", st.chip)}>{st.label}</span>
                {it.target_count !== null && it.kind !== "mock_exam" && (
                  <span>
                    {Math.min(it.progress, it.target_count)}/{it.target_count} {tx("plan.soal")}
                  </span>
                )}
              </p>
            </div>
            {!it.done && it.scheduled_for <= today && (
              <Button asChild size="sm" className={cn("h-8 rounded-full px-3", active ? "vk-red border-transparent text-white" : "")} variant={active ? "default" : "outline"}>
                <Link href={it.href} aria-label={tx("plan.mulai_title", { title: localizeTitle(it.title) })}>
                  <Play className="size-3.5" /> {tx("plan.mulai")}
                </Link>
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
