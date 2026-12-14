"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import {
  BarChart3,
  Bell,
  CalendarCheck,
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  Clock,
  Download,
  Flame,
  Home,
  ListChecks,
  Loader2,
  RotateCcw,
  Settings,
  Sparkles,
  Target,
  Trash2,
  XCircle,
} from "lucide-react";
import { BrushLine, VkOrnaments } from "@/components/cards/vk-dashboard";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import {
  type PlanItem,
  type Planner,
  fmtDate,
  fmtMinutes,
  kindStyle,
  plannerSchema,
  weekStartOf,
} from "@/lib/planner-schemas";
import { dowShort } from "@/lib/planner-schemas";
import { localizedMap } from "@/lib/i18n/runtime";
import { I18nProvider, tNow, useI18n, type I18nKey, type TVars } from "@/lib/i18n/auth-i18n";
import { cn } from "@/lib/utils";
import { AgendaList, type CalView, CalendarToolbar, MonthGrid, WeekGrid, rangeFor } from "./planner-calendar";
import { PlanGenerator, pill } from "./planner-generator";

const TABS = [
  { id: "beranda", label: "Beranda", icon: Home },
  { id: "rencana", label: "Rencana Belajar", icon: ListChecks },
  { id: "kalender", label: "Kalender", icon: CalendarDays },
  { id: "buat", label: "Buat Jadwal", icon: Sparkles },
  { id: "progress", label: "Progress", icon: BarChart3 },
  { id: "integrasi", label: "Integrasi Kalender", icon: CalendarCheck },
  { id: "pengaturan", label: "Pengaturan", icon: Settings },
] as const;
type Tab = (typeof TABS)[number]["id"];
const CAT_LABEL = localizedMap("plan.kind", ["kanji", "vocabulary", "grammar", "reading", "listening"] as const);
const ICS_URL = "/api/v1/planner/calendar.ics";

/** Teks kerangka halaman dari kamus i18n (namespace planner). Isi tiap tab masih bahasa Indonesia. */
function usePT() {
  const { t, locale } = useI18n();
  const pt = (key: string, vars?: TVars) => t(`planner.${key}` as I18nKey, vars);
  const mins = (m: number) => {
    const h = Math.floor(m / 60);
    const r = m % 60;
    return h ? (r ? pt("hrMin", { h, m: r }) : pt("hr", { h })) : pt("min", { m: r });
  };
  return { t: pt, locale, mins };
}

export function StudyPlanner() {
  return (
    <I18nProvider>
      <StudyPlannerInner />
    </I18nProvider>
  );
}

function StudyPlannerInner() {
  const { t: tx } = useI18n();
  const { t } = usePT();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = (TABS.find((t) => t.id === params.get("tab"))?.id ?? "beranda") as Tab;
  const [base, setBase] = useState<Planner | null>(null);
  const [cal, setCal] = useState<Planner | null>(null);
  const [view, setView] = useState<CalView>("week");
  const [anchor, setAnchor] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const setTab = (t: Tab) => {
    const q = new URLSearchParams(params.toString());
    if (t === "beranda") q.delete("tab");
    else q.set("tab", t);
    router.replace(`${pathname}${q.size ? `?${q}` : ""}`, { scroll: false });
  };

  // Data dasar: 42 hari mulai Senin minggu ini (agenda, minggu ini, daftar rencana awal)
  const load = useCallback(() => {
    api("/planner?days=7", plannerSchema)
      .then((p) => setBase(p))
      .catch((e) => toast.error(e instanceof Error ? e.message : tNow("plan.gagal_memuat_study_planner")));
  }, []);
  useEffect(load, [load]);

  const today = base?.today ?? null;
  const a = anchor ?? today;
  const loadCal = useCallback(() => {
    if (!a) return;
    const r = rangeFor(view, a);
    api(`/planner?start=${r.start}&days=${r.days}`, plannerSchema)
      .then(setCal)
      .catch((e) => toast.error(e instanceof Error ? e.message : tNow("plan.gagal_memuat_kalender")));
  }, [a, view]);
  useEffect(() => {
    if (tab === "kalender") loadCal();
  }, [tab, loadCal]);

  async function toggle(item: PlanItem) {
    try {
      await api(`/planner/items/${item.id}`, null, { method: "PATCH", body: { completed: !item.manual_done } });
      load();
      if (tab === "kalender") loadCal();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("plan.gagal_menyimpan"));
    }
  }

  async function remove() {
    if (!base?.plan) return;
    try {
      await api(`/planner/plans/${base.plan.id}`, null, { method: "DELETE" });
      setConfirmDelete(false);
      load();
      toast.success(tx("plan.rencana_dihapus"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("plan.gagal_menghapus"));
    }
  }

  const p = base;
  const plan = p?.plan ?? null;

  return (
    <div className="manabi-glass manabi-omatsuri manabi-planner manabi-hatsumode relative" data-testid="planner-page">
      <SceneBackdrop theme="hatsumode-night" />
      <VkOrnaments />

      <div className="mx-auto w-full max-w-[var(--sp-content-max-width)]">
      {/* 40% atas: pemandangan Hatsumode malam (ema 謹賀新年 + jam analog tepat 12), judul di dasarnya */}
      <header className="manabi-hatsumode-hero pb-5">
        <div className="sp-hero-glow w-fit max-w-full min-w-0">
          <div className="flex items-center gap-4">
            <span aria-hidden className="vk-red grid size-16 shrink-0 place-items-center rounded-2xl text-white sm:size-[72px]">
              <CalendarDays className="size-8 sm:size-9" strokeWidth={1.8} />
            </span>
            <div className="min-w-0">
              <h1 className="font-serif text-3xl leading-tight font-semibold whitespace-nowrap text-[var(--sp-title)] sm:text-[42px]">{t("title")}</h1>
              <p lang="ja" data-testid="planner-title-ja" className="flex items-center gap-3 text-[var(--sp-accent)]">
                <span className="font-serif-jp text-lg tracking-[0.12em] whitespace-nowrap sm:text-xl">{t("titleJa")}</span>
                <BrushLine className="h-3 w-16 shrink-0 sm:w-32" />
              </p>
            </div>
          </div>
          <p className="mt-2.5 max-w-2xl text-sm font-medium text-[var(--sp-text)]">{t("subtitle")}</p>
        </div>
      </header>

      <nav aria-label={t("menu")} className="mb-4 flex gap-2 overflow-x-auto pb-1" role="tablist">
        {TABS.map((tb) => (
          <button
            key={tb.id}
            type="button"
            role="tab"
            aria-selected={tab === tb.id}
            onClick={() => setTab(tb.id)}
            data-testid={`tab-${tb.id}`}
            className={cn(
              "flex h-10 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-semibold shadow-sm transition-colors",
              tab === tb.id ? "vk-red border-transparent text-white" : "bg-white/90 text-[#5a3a40] hover:bg-white dark:bg-white/10 dark:text-white/85",
            )}
          >
            <tb.icon className="size-4" /> {t(`tab_${tb.id}`)}
          </button>
        ))}
      </nav>

      {!p ? (
        <Skeleton className="h-96 w-full rounded-3xl" />
      ) : (
        <>
          {p.srs_due > 0 && (tab === "beranda" || tab === "rencana") && (
            <div className="mb-4 flex items-center gap-3 rounded-2xl border bg-white/85 p-3 text-sm dark:bg-white/5">
              <RotateCcw className="size-5 shrink-0 text-[#bd252d]" />
              <span className="flex-1">
                <b>{t("srsDueA", { n: p.srs_due })}</b> {t("srsDueB")}
              </span>
              <Button asChild size="sm" variant="outline" className="h-8 rounded-full">
                <Link href="/practice?mode=review">{t("startReview")}</Link>
              </Button>
            </div>
          )}

          {!plan && tab !== "buat" && tab !== "integrasi" ? (
            <EmptyPlan onCreate={() => setTab("buat")} />
          ) : tab === "beranda" && plan ? (
            <Beranda p={p} onToggle={toggle} goTab={setTab} />
          ) : tab === "rencana" && plan ? (
            <PlanList p={p} onToggle={toggle} onDelete={() => setConfirmDelete(true)} />
          ) : tab === "kalender" ? (
            <Card className="rounded-3xl">
              <CardContent className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <SectionTitle icon={<CalendarDays />} title={tx("plan.kalender_belajar")} />
                  <CalendarToolbar view={view} anchor={a!} today={p.today} onView={setView} onAnchor={setAnchor} />
                </div>
                {!cal ? (
                  <Skeleton className="h-80 w-full" />
                ) : view === "week" ? (
                  <WeekGrid items={cal.items} start={weekStartOf(a!)} today={p.today} />
                ) : view === "month" ? (
                  <MonthGrid
                    items={cal.items}
                    start={rangeFor("month", a!).start}
                    month={a!}
                    today={p.today}
                    onPick={(d) => {
                      setAnchor(d);
                      setView("day");
                    }}
                  />
                ) : (
                  <AgendaList items={cal.items} today={p.today} onToggle={toggle} empty={tx("plan.tidak_ada_sesi_di_hari")} />
                )}
                <Legend />
              </CardContent>
            </Card>
          ) : tab === "buat" ? (
            <PlanGenerator
              data={p}
              onSaved={(np) => {
                setBase(np);
                setTab("beranda");
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            />
          ) : tab === "progress" && plan ? (
            <ProgressTab p={p} />
          ) : tab === "integrasi" ? (
            <IntegrationTab hasPlan={!!plan} reminder={plan?.weekly_schedule.reminder_minutes ?? 15} />
          ) : tab === "pengaturan" && plan ? (
            <SettingsTab key={plan.id} p={p} onSaved={load} onDelete={() => setConfirmDelete(true)} />
          ) : null}

          <Stats p={p} />
        </>
      )}
      </div>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("delTitle")}</DialogTitle>
            <DialogDescription>{t("delBody")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>
              {t("cancel")}
            </Button>
            <Button variant="destructive" onClick={() => void remove()}>
              {t("delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ---------- Bagian kecil ---------- */

function SectionTitle({ icon, title, sub }: { icon: ReactNode; title: string; sub?: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-[#bd252d] [&_svg]:size-5 dark:text-[#ff8f99]">{icon}</span>
      <div>
        <h2 className="font-serif text-lg leading-tight font-semibold">{title}</h2>
        {sub && <p className="text-muted-foreground text-xs">{sub}</p>}
      </div>
    </div>
  );
}

function Bar({ value, className }: { value: number; className?: string }) {
  return (
    <div className="h-2 overflow-hidden rounded-full bg-[#f1d6cb]/70 dark:bg-white/10">
      <div className={cn("h-full rounded-full", className ?? "vk-red")} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap gap-3 text-xs">
      {["vocabulary", "kanji", "grammar", "reading", "listening", "review", "mock_exam"].map((k) => (
        <span key={k} className="text-muted-foreground flex items-center gap-1.5">
          <span className={cn("size-2.5 rounded-full", kindStyle(k).dot)} /> {kindStyle(k).label}
        </span>
      ))}
    </div>
  );
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

function EmptyPlan({ onCreate }: { onCreate: () => void }) {
  const { t } = usePT();
  return (
    <Card className="rounded-3xl">
      <CardContent className="py-10 text-center">
        <span className="vk-red mx-auto grid size-14 place-items-center rounded-2xl text-white">
          <CalendarPlus className="size-7" />
        </span>
        <p className="mt-3 font-serif text-lg font-semibold">{t("emptyTitle")}</p>
        <p className="text-muted-foreground mx-auto mt-1 max-w-md text-sm">
          {t("emptyBody")}
        </p>
        <Button className="vk-red mt-4 h-10 rounded-full border-transparent px-5 font-semibold" onClick={onCreate} data-testid="empty-create">
          <Sparkles /> {t("create")}
        </Button>
      </CardContent>
    </Card>
  );
}

/* ---------- Beranda ---------- */

function Beranda({ p, onToggle, goTab }: { p: Planner; onToggle: (i: PlanItem) => void; goTab: (t: Tab) => void }) {
  const { t: tx } = useI18n();
  const plan = p.plan!;
  const pr = plan.weekly_schedule;
  const s = p.summary;
  const todayDone = p.today_items.filter((i) => i.done).length;
  const weekStart = weekStartOf(p.today);
  return (
    <div className="grid gap-4 lg:grid-cols-12">
      <article className="vk-red relative overflow-hidden rounded-3xl p-5 text-white lg:col-span-4" data-testid="planner-target">
        <p className="text-sm text-white/85">{tx("plan.myTarget")}</p>
        <p className="font-serif text-4xl font-semibold">JLPT N{pr.jlpt_level}</p>
        <p className="mt-3 text-sm text-white/85">{tx("plan.examDate")}</p>
        <p className="text-lg font-semibold">{plan.ends_on ? fmtDate(plan.ends_on, { day: "numeric", month: "long", year: "numeric" }) : "-"}</p>
        {plan.days_to_exam !== null && <p className="text-sm text-white/90">{tx("plan.daysLeft", { n: plan.days_to_exam })}</p>}
        <div className="mt-4 space-y-1 text-sm text-white/90">
          <p>{tx("plan.studyDays", { days: (pr.study_days ?? []).map((d) => dowShort(d)).join(", ") || "-" })}</p>
          <p>{tx("plan.startLine", { time: pr.start_time ?? "-", min: pr.session_minutes ?? "-" })}</p>
          <p>{tx("plan.createdOn", { date: fmtDate(plan.starts_on, { day: "numeric", month: "short", year: "numeric" }) })}</p>
        </div>
        <span aria-hidden lang="ja" className="font-serif-jp absolute -right-2 -bottom-5 text-[96px] leading-none text-white/15">
          試験
        </span>
      </article>

      <Card className="rounded-3xl lg:col-span-4">
        <CardContent className="space-y-3">
          <SectionTitle icon={<Target />} title={tx("plan.progressTitle", { n: pr.jlpt_level ?? "" })} sub={tx("plan.progressSub")} />
          <div className="flex items-end justify-between">
            <p className="text-4xl font-bold tabular-nums" data-testid="plan-progress">
              {pct(plan.done_items, plan.total_items)}%
            </p>
            <p className="text-muted-foreground text-xs">
              {tx("plan.nSessions", { n: `${plan.done_items}/${plan.total_items}` })}
            </p>
          </div>
          <Bar value={pct(plan.done_items, plan.total_items)} />
          <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
            {s.by_kind.map((k) => (
              <div key={k.kind} className={cn("rounded-xl border px-1.5 py-1 text-center", kindStyle(k.kind).chip)}>
                <p className="truncate text-[11px] font-semibold">{kindStyle(k.kind).label}</p>
                <p className="text-sm font-bold tabular-nums">
                  {k.done}/{k.total}
                </p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card className="rounded-3xl lg:col-span-4">
        <CardContent className="space-y-3">
          <SectionTitle icon={<CalendarCheck />} title={tx("plan.agenda_hari_ini")} sub={fmtDate(p.today, { weekday: "long", day: "numeric", month: "long", year: "numeric" })} />
          {p.today_items.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold">
                {tx("plan.todayDone", { done: todayDone, total: p.today_items.length, pct: pct(todayDone, p.today_items.length) })}
              </p>
              <Bar value={pct(todayDone, p.today_items.length)} className="bg-emerald-500" />
            </div>
          )}
          <AgendaList items={p.today_items} today={p.today} onToggle={onToggle} empty={tx("plan.hari_ini_bukan_hari_belajar")} />
        </CardContent>
      </Card>

      <Card className="rounded-3xl lg:col-span-8">
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SectionTitle icon={<CalendarDays />} title={tx("plan.kalender_minggu_ini")} />
            <Button variant="outline" size="sm" className="h-8 rounded-full bg-white/80" onClick={() => goTab("kalender")}>
              {tx("plan.buka_kalender")}
            </Button>
          </div>
          <WeekGrid items={p.items} start={weekStart} today={p.today} compact />
          <Legend />
        </CardContent>
      </Card>

      <div className="space-y-4 lg:col-span-4">
        <Card className="rounded-3xl">
          <CardContent className="space-y-3">
            <SectionTitle icon={<CalendarCheck />} title={tx("plan.integrasi_kalender")} />
            <div className="flex items-center justify-between rounded-2xl border bg-white/75 p-2.5 text-sm dark:bg-white/5">
              <span className="font-semibold">{tx("plan.google_calendar")}</span>
              <span className="rounded-full border border-[#d3d6ec] bg-[#ecedf7] px-2 py-0.5 text-xs font-semibold text-[#3b4377]" data-testid="gcal-status">
                {tx("plan.belum_terhubung")}
              </span>
            </div>
            <p className="text-muted-foreground text-xs">{tx("plan.sinkronisasi_otomatis_menyusul_sekarang_")}</p>
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm" className="vk-red h-9 rounded-full border-transparent px-4 font-semibold">
                <a href={ICS_URL} download data-testid="ics-download">
                  <Download /> {tx("plan.unduh_ics")}
                </a>
              </Button>
              <Button size="sm" variant="outline" className="h-9 rounded-full bg-white/80" onClick={() => goTab("integrasi")}>
                {tx("plan.cara_impor")}
              </Button>
            </div>
          </CardContent>
        </Card>
        <Card className="rounded-3xl">
          <CardContent className="space-y-2">
            <SectionTitle icon={<Settings />} title={tx("plan.preferensi_belajar")} />
            <div className="grid grid-cols-2 gap-2 text-sm">
              <Pref label={tx("plan.jam_mulai")} value={pr.start_time} />
              <Pref label={tx("plan.durasi_sesi")} value={tx("plan.m", { m: pr.session_minutes ?? "-" })} />
              <Pref label={tx("plan.jeda")} value={tx("plan.m", { m: pr.break_minutes ?? "-" })} />
              <Pref label={tx("plan.intensitas")} value={{ relaxed: tx("plan.santai"), normal: tx("plan.normal"), intensive: tx("plan.intensif") }[pr.intensity]} />
            </div>
            <Button variant="outline" size="sm" className="h-8 rounded-full bg-white/80" onClick={() => goTab("pengaturan")}>
              {tx("plan.ubah_preferensi")}
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function Pref({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border bg-white/75 px-2.5 py-1.5 dark:bg-white/5">
      <p className="text-muted-foreground text-[11px]">{label}</p>
      <p className="font-semibold tabular-nums">{value}</p>
    </div>
  );
}

/* ---------- Rencana Belajar ---------- */

function PlanList({ p, onToggle, onDelete }: { p: Planner; onToggle: (i: PlanItem) => void; onDelete: () => void }) {
  const { t: tx } = useI18n();
  const plan = p.plan!;
  const [all, setAll] = useState<PlanItem[] | null>(null);
  const [showPast, setShowPast] = useState(false);
  useEffect(() => {
    api(`/planner?start=${plan.starts_on}&days=62`, plannerSchema)
      .then((r) => setAll(r.items))
      .catch(() => setAll([]));
  }, [plan.starts_on, p]);
  const items = (all ?? []).filter((i) => showPast || i.scheduled_for >= p.today);
  const days = [...new Set(items.map((i) => i.scheduled_for))];
  return (
    <Card className="rounded-3xl">
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <SectionTitle
            icon={<ListChecks />}
            title={plan.title}
            sub={tx("plan.rangeLine", { from: fmtDate(plan.starts_on, { day: "numeric", month: "short" }), to: plan.ends_on ? fmtDate(plan.ends_on, { day: "numeric", month: "short", year: "numeric" }) : "-", n: plan.total_items })}
          />
          <div className="flex gap-2">
            <Button size="sm" variant="outline" className="h-8 rounded-full bg-white/80" onClick={() => setShowPast((v) => !v)}>
              {showPast ? tx("plan.sembunyikan_yang_lewat") : tx("plan.tampilkan_yang_lewat")}
            </Button>
            <Button size="sm" variant="ghost" className="h-8 rounded-full" onClick={onDelete} aria-label={tx("plan.hapus_rencana")}>
              <Trash2 />
            </Button>
          </div>
        </div>
        {!all ? (
          <Skeleton className="h-60 w-full" />
        ) : (
          <div className="space-y-4" data-testid="plan-list">
            {days.map((d) => (
              <section key={d}>
                <h3 className={cn("mb-1.5 text-sm font-semibold", d === p.today && "text-[#a3172a] dark:text-[#ffb3b9]")}>
                  {fmtDate(d, { weekday: "long", day: "numeric", month: "long" })}
                  {d === p.today && tx("plan.hari_ini")}
                </h3>
                <AgendaList items={items.filter((i) => i.scheduled_for === d)} today={p.today} onToggle={onToggle} empty="" />
              </section>
            ))}
            <p className="text-muted-foreground text-xs">
              {tx("plan.daftar_menampilkan_62_hari_pertama")}
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/* ---------- Progress ---------- */

function ProgressTab({ p }: { p: Planner }) {
  const { t: tx } = useI18n();
  const plan = p.plan!;
  const s = p.summary;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="rounded-3xl">
        <CardContent className="space-y-4">
          <SectionTitle icon={<ListChecks />} title={tx("plan.kepatuhan_jadwal")} sub={tx("plan.dari_sesi_yang_sudah_lewat")} />
          <div className="flex items-end gap-3">
            <p className="text-4xl font-bold tabular-nums">{plan.past_items ? `${pct(plan.past_done, plan.past_items)}%` : "-"}</p>
            <p className="text-muted-foreground pb-1 text-sm">
              {tx("plan.nSessions", { n: `${plan.past_done}/${plan.past_items}` })}
            </p>
          </div>
          <ul className="space-y-3" data-testid="progress-by-kind">
            {s.by_kind.map((k) => (
              <li key={k.kind}>
                <div className="mb-1 flex justify-between text-sm">
                  <span className="font-semibold">{kindStyle(k.kind).label}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {tx("plan.kindLine", { done: k.done, total: k.total })} · {k.past ? tx("plan.onTime", { pct: pct(k.past_done, k.past) }) : tx("plan.nonePast")}
                  </span>
                </div>
                <Bar value={pct(k.done, k.total)} className={kindStyle(k.kind).bar} />
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      <Card className="rounded-3xl">
        <CardContent className="space-y-4">
          <SectionTitle icon={<BarChart3 />} title={tx("plan.akurasi_per_kategori")} sub={tx("plan.dari_semua_jawabanmu_dipakai_untuk")} />
          <ul className="space-y-3" data-testid="progress-accuracy">
            {s.accuracy.map((c) => (
              <li key={c.category}>
                <div className="mb-1 flex justify-between text-sm">
                  <span className="font-semibold">{CAT_LABEL[c.category] ?? c.category}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {c.accuracy_pct === null ? tx("plan.noAnswers") : tx("plan.accLine", { pct: c.accuracy_pct, n: c.answered })}
                  </span>
                </div>
                <Bar value={c.accuracy_pct ?? 0} className={kindStyle(c.category).bar} />
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground text-xs">
            {tx("plan.angka_ini_bukan_prediksi_lulus")}
          </p>
        </CardContent>
      </Card>
      <Card className="rounded-3xl lg:col-span-2">
        <CardContent className="grid gap-3 sm:grid-cols-3">
          <Pref label={tx("plan.waktu_belajar_dari_sesi_selesai")} value={fmtMinutes(s.minutes_done)} />
          <Pref label={tx("plan.minggu_ini_selesai_rencana")} value={`${fmtMinutes(s.week_minutes_done)} / ${fmtMinutes(s.week_minutes_planned)}`} />
          <Pref label={tx("plan.streak_terpanjang")} value={tx("plan.nDays", { n: s.streak_longest })} />
        </CardContent>
      </Card>
    </div>
  );
}

/* ---------- Integrasi Kalender ---------- */

function IntegrationTab({ hasPlan, reminder }: { hasPlan: boolean; reminder: number }) {
  const { t: tx } = useI18n();
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="rounded-3xl">
        <CardContent className="space-y-3">
          <SectionTitle icon={<CalendarCheck />} title={tx("plan.google_calendar")} sub={tx("plan.sinkronisasi_otomatis_dua_arah")} />
          <div className="flex items-center justify-between rounded-2xl border bg-white/75 p-3 text-sm dark:bg-white/5">
            <span className="font-semibold">{tx("plan.status")}</span>
            <span className="rounded-full border border-[#d3d6ec] bg-[#ecedf7] px-2 py-0.5 text-xs font-semibold text-[#3b4377]">{tx("plan.belum_terhubung")}</span>
          </div>
          <p className="text-sm">
            {tx("plan.koneksi_langsung_ke_google_calendar")}
          </p>
          <Button disabled className="h-10 rounded-full px-5" title={tx("plan.belum_tersedia")}>
            {tx("plan.hubungkan_google_segera")}
          </Button>
        </CardContent>
      </Card>
      <Card className="rounded-3xl">
        <CardContent className="space-y-3">
          <SectionTitle icon={<Download />} title={tx("plan.ekspor_ke_kalender_ics")} sub={tx("plan.berfungsi_sekarang_untuk_semua_aplikasi")} />
          <p className="text-sm">
            {tx("plan.icsBody")}
            {reminder ? tx("plan.icsReminder", { n: reminder }) : ""}.
          </p>
          {hasPlan ? (
            <Button asChild className="vk-red h-10 rounded-full border-transparent px-5 font-semibold">
              <a href={ICS_URL} download data-testid="ics-download-integrasi">
                <Download /> {tx("plan.unduh_manabi_study_planner_ics")}
              </a>
            </Button>
          ) : (
            <p className="text-muted-foreground text-sm">{tx("plan.buat_rencana_dulu_supaya_ada")}</p>
          )}
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            <li>{tx("plan.buka_google_calendar_di_komputer")}</li>
            <li>{tx("plan.pilih_impor_ekspor_lalu_pilih")}</li>
            <li>{tx("plan.pilih_kalender_tujuan_sebaiknya_buat")}</li>
          </ol>
          <p className="text-muted-foreground text-xs">
            {tx("plan.catatan_jujur_ini_salinan_sekali")}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

/* ---------- Pengaturan ---------- */

function SettingsTab({ p, onSaved, onDelete }: { p: Planner; onSaved: () => void; onDelete: () => void }) {
  const { t: tx } = useI18n();
  const plan = p.plan!;
  const pr = plan.weekly_schedule;
  const [title, setTitle] = useState(plan.title);
  const [level, setLevel] = useState(pr.jlpt_level);
  const [startTime, setStartTime] = useState(pr.start_time);
  const [session, setSession] = useState(pr.session_minutes);
  const [brk, setBrk] = useState(pr.break_minutes);
  const [reminder, setReminder] = useState(pr.reminder_minutes);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      await api(`/planner/plans/${plan.id}`, null, {
        method: "PATCH",
        body: { title, jlpt_level: level, start_time: startTime, session_minutes: session, break_minutes: brk, reminder_minutes: reminder },
      });
      toast.success(tx("plan.preferensi_disimpan_jam_semua_sesi"));
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("plan.gagal_menyimpan"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="rounded-3xl">
        <CardContent className="space-y-3">
          <SectionTitle icon={<Settings />} title={tx("plan.preferensi_rencana")} sub={tx("plan.jam_semua_sesi_dihitung_ulang")} />
          <div className="space-y-1.5">
            <Label htmlFor="set-title" className="text-xs font-semibold">
              {tx("plan.nama_rencana")}
            </Label>
            <Input id="set-title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <SelectField id="set-level" label={tx("plan.target_jlpt")} value={level} onChange={setLevel} options={[5, 4, 3, 2, 1].map((n) => [n, `N${n}`])} />
            <div className="space-y-1.5">
              <Label htmlFor="set-start" className="text-xs font-semibold">
                {tx("plan.jam_mulai")}
              </Label>
              <Input id="set-start" type="time" value={startTime} onChange={(e) => e.target.value && setStartTime(e.target.value)} />
            </div>
            <SelectField id="set-session" label={tx("plan.durasi_sesi")} value={session} onChange={setSession} options={[15, 25, 30, 45, 60, 90, 120].map((n) => [n, tx("plan.n_menit", { n })])} />
            <SelectField id="set-break" label={tx("plan.jeda_antar_sesi")} value={brk} onChange={setBrk} options={[0, 5, 10, 15, 20, 30].map((n) => [n, tx("plan.n_menit", { n })])} />
          </div>
          <p className="text-muted-foreground text-xs">{tx("plan.hari_belajar_tanggal_ujian_dan")}</p>
          <div className="flex flex-wrap gap-2">
            <Button className="vk-red h-10 rounded-full border-transparent px-5 font-semibold" disabled={busy || !title.trim()} onClick={() => void save()} data-testid="settings-save">
              {busy && <Loader2 className="animate-spin" />} {tx("plan.simpan_preferensi")}
            </Button>
            <Button variant="outline" className={pill} onClick={onDelete}>
              <Trash2 /> {tx("plan.hapus_rencana")}
            </Button>
          </div>
        </CardContent>
      </Card>
      <Card className="rounded-3xl">
        <CardContent className="space-y-3">
          <SectionTitle icon={<Bell />} title={tx("plan.pengingat_belajar")} />
          <SelectField
            id="set-reminder"
            label={tx("plan.pengingat_di_file_kalender_ics")}
            value={reminder}
            onChange={setReminder}
            options={[[0, tx("plan.tanpa_pengingat")], ...[5, 10, 15, 30, 60].map((n) => [n, tx("plan.n_menit_sebelum_sesi", { n })] as [number, string])]}
          />
          <div className="rounded-2xl border border-[#eedcb8] bg-[#fbf3e4]/80 p-3 text-sm text-[#6b4a10] dark:bg-amber-500/10 dark:text-amber-200">
            <p className="font-semibold">{tx("plan.notifikasi_dari_manabi_belum_aktif")}</p>
            <p className="mt-1 text-xs">
              {tx("plan.pengingat_harian_ringkasan_mingguan_dan")}
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function SelectField({
  id,
  label,
  value,
  onChange,
  options,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (n: number) => void;
  options: [number, string][];
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs font-semibold">
        {label}
      </Label>
      <NativeSelect id={id} value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

/* ---------- Statistik bawah (seperti Grammar Library) ---------- */

function Stats({ p }: { p: Planner }) {
  const { t, mins } = usePT();
  const s = p.summary;
  const items: { label: string; value: string; icon: ReactNode; sub: string; progress?: number }[] = [
    {
      label: t("s_streak"),
      value: t("days", { n: s.streak_current }),
      icon: <Flame className="size-6" strokeWidth={1.8} />,
      sub: s.studied_today ? t("studiedToday") : t("longest", { n: s.streak_longest }),
    },
    {
      label: t("s_done"),
      value: String(s.sessions_done),
      icon: <CheckCircle2 className="size-6" strokeWidth={1.8} />,
      sub: t("scheduledStudy", { t: mins(s.minutes_done) }),
    },
    {
      label: t("s_missed"),
      value: String(s.sessions_missed),
      icon: <XCircle className="size-6" strokeWidth={1.8} />,
      sub: t("missedSub"),
    },
    {
      label: t("s_week"),
      value: `${s.week_done}/${s.week_total}`,
      icon: <Clock className="size-6" strokeWidth={1.8} />,
      sub: t("ofMinutes", { a: mins(s.week_minutes_done), b: mins(s.week_minutes_planned) }),
      progress: pct(s.week_done, s.week_total),
    },
  ];
  return (
    <section aria-label={t("statsLabel")} className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4" data-testid="planner-stats">
      {items.map((it) => (
        <article key={it.label} className="bg-card flex items-center gap-3 rounded-3xl border p-3 sm:gap-4 sm:p-4">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/85 text-[#bd252d] shadow-sm sm:size-14 dark:bg-white/10 dark:text-[#ffb3b9]">
            {it.icon}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-muted-foreground text-xs sm:text-sm">{it.label}</p>
            <p className="text-2xl leading-tight font-bold tabular-nums sm:text-[28px]" data-testid="planner-stat-value">
              {it.value}
            </p>
            <p className="text-muted-foreground truncate text-[11px] sm:text-xs">{it.sub}</p>
            {it.progress !== undefined && (
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#f1d6cb]/70 dark:bg-white/10">
                <div className="vk-red h-full rounded-full" style={{ width: `${it.progress}%` }} />
              </div>
            )}
          </div>
        </article>
      ))}
    </section>
  );
}
