"use client";

/**
 * Pusat hafalan Kosakata & Kanji: jadwal SM-2 terpisah per jenis, statistik, perkiraan review,
 * daftar belum dikuasai, dan riwayat belajar dari log review (card_reviews).
 */

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { ArrowLeft, BookOpen, CalendarClock, Flame, Layers, Play, Repeat, Sparkles, Target, TrendingUp } from "lucide-react";
import { FlashcardReview } from "@/components/cards/flashcard-review";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import {
  CARD_KIND_LABEL,
  cardListSchema,
  srsKindStatsSchema,
  studyHistorySchema,
  type CardKind,
  type SrsKindStats,
  type StudyCard,
  type StudyHistory,
} from "@/lib/card-schemas";
import { STATUS_LABEL } from "@/lib/collect-schemas";
import { cn } from "@/lib/utils";
import { INTL_LOCALE, tNow, useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";
import { getActiveLocale, localizedMap } from "@/lib/i18n/runtime";

const nf = new Intl.NumberFormat("id-ID");
const KIND_TABS: { kind: CardKind; ja: string }[] = [
  { kind: "vocabulary", ja: "語彙" },
  { kind: "kanji", ja: "漢字" },
];
const GRADE_LABEL: Record<string, string> = localizedMap("enum.grade", ["again", "hard", "good", "easy"]);
const STATUS_COLOR: Record<string, string> = {
  new: "bg-slate-300 dark:bg-slate-600",
  learning: "bg-amber-400",
  familiar: "bg-sky-400",
  mastered: "bg-emerald-500",
};

export const detailHref = (c: { kind: CardKind; term: string; id?: string; card_id?: string }) =>
  c.kind === "kanji" ? `/cards/kanji/${encodeURIComponent(c.term)}` : `/cards/word/${c.id ?? c.card_id}`;

function dayLabel(iso: string, opts: Intl.DateTimeFormatOptions) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString(INTL_LOCALE[getActiveLocale()], opts);
}

export function StudyCenter() {
  const { t: tx, locale } = useI18n();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const kind: CardKind = params.get("kind") === "kanji" ? "kanji" : "vocabulary";
  const [session, setSession] = useState<null | "due" | "all">(null);
  const [stats, setStats] = useState<SrsKindStats | null>(null);
  const [history, setHistory] = useState<StudyHistory | null>(null);
  const [weak, setWeak] = useState<{ items: StudyCard[]; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  const load = useCallback(async () => {
    try {
      const [s, h, w] = await Promise.all([
        api(`/cards/srs-stats?kind=${kind}`, srsKindStatsSchema),
        api(`/cards/history?days=30`, studyHistorySchema),
        api(`/cards?kind=${kind}&not_mastered=true&limit=24`, cardListSchema),
      ]);
      setStats(s);
      setHistory(h);
      setWeak(w);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : tNow("cards2.gagal_memuat_statistik_hafalan"));
    }
  }, [kind]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, version]);

  const setKind = (k: CardKind) => {
    const sp = new URLSearchParams(params.toString());
    sp.set("kind", k);
    setStats(null);
    setWeak(null);
    router.replace(`${pathname}?${sp.toString()}`, { scroll: false });
  };

  if (session)
    return (
      <div className="pt-20 sm:pt-28 lg:pt-[clamp(6rem,10vw,9rem)]">
        <FlashcardReview
          kind={kind}
          dueOnly={session === "due"}
          onExit={() => {
            setSession(null);
            setVersion((v) => v + 1);
          }}
        />
      </div>
    );

  return (
    <div className="space-y-5 pt-20 sm:pt-28 lg:pt-[clamp(6rem,10vw,9rem)]" data-testid="vk-study">
      <div className="space-y-2">
        <Link
          href="/cards"
          className="vk-hero-shadow inline-flex items-center gap-1.5 text-sm font-semibold text-[#a3172a] hover:underline dark:text-[#ffb3b9]"
        >
          <ArrowLeft className="size-4" /> {tx("cards2.kosakata_kanji")}
        </Link>
        <h1 className="vk-hero-shadow font-serif-jp text-3xl font-bold text-[#811c25] sm:text-4xl dark:text-[#ffd9dc]">
          {tx("cards2.hafalan")} <span lang="ja">暗記</span>
        </h1>
        <p className="vk-hero-shadow max-w-2xl text-sm text-[#4b3438] dark:text-white/80">
          {tx("cards2.jadwal_spaced_repetition_sm_2")}
        </p>
      </div>

      <div className="bg-card inline-flex rounded-full border p-1" role="tablist" aria-label={tx("cards2.jenis_kartu")}>
        {KIND_TABS.map((t) => (
          <button
            key={t.kind}
            role="tab"
            aria-selected={kind === t.kind}
            data-testid={`vk-study-tab-${t.kind}`}
            onClick={() => setKind(t.kind)}
            className={cn(
              "rounded-full px-4 py-1.5 text-sm font-semibold transition",
              kind === t.kind ? "vk-red text-white shadow" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {CARD_KIND_LABEL[t.kind]}{locale !== "ja" && <> <span lang="ja">{t.ja}</span></>}
          </button>
        ))}
      </div>

      {error && <p className="bg-card text-destructive rounded-2xl border p-4 text-sm">{error}</p>}

      {!stats ? (
        <Skeleton className="h-40 rounded-3xl" />
      ) : (
        <>
          <section className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-6" aria-label={tx("cards2.statistik_hafalan")} data-testid="vk-study-stats">
            <Tile icon={<Target />} label={tx("cards2.jatuh_tempo")} value={stats.due_now} />
            <Tile icon={<Sparkles />} label={tx("cards2.belum_pernah_dihafal")} value={stats.new} />
            <Tile icon={<Repeat />} label={tx("cards2.sedang_dipelajari")} value={stats.learning} hint={tx("cards2.interval_21_hari")} />
            <Tile icon={<Layers />} label={tx("cards2.matang")} value={stats.mature} hint={tx("cards2.interval_21_hari2")} />
            <Tile
              icon={<TrendingUp />}
              label={tx("cards2.akurasi_review")}
              value={stats.accuracy === null ? null : `${Math.round(stats.accuracy * 100)}%`}
              hint={tx("cards2.reviews_total_review", { reviews_total: nf.format(stats.reviews_total) })}
            />
            <Tile icon={<CalendarClock />} label={tx("cards2.diulang_hari_ini")} value={stats.reviewed_today} />
          </section>

          <section className="bg-card flex flex-col gap-3 rounded-3xl border p-4 sm:flex-row sm:items-center sm:p-5">
            <div className="flex-1 text-sm">
              <p className="font-semibold">
                {stats.total === 0
                  ? tx("cards.emptyAll", { kind: tx(`cards.kindWord.${kind}` as I18nKey) })
                  : stats.due_now
                    ? tx("cards2.due_now_kartu_jatuh_tempo", { due_now: nf.format(stats.due_now) })
                    : tx("cards2.tidak_ada_kartu_yang_jatuh")}
              </p>
              <p className="text-muted-foreground">
                {tx("cards2.review_jatuh_tempo_hanya_memuat")}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                className="vk-red text-white"
                disabled={!stats.due_now}
                onClick={() => setSession("due")}
                data-testid="vk-study-due"
              >
                <Play className="size-4" /> Review jatuh tempo ({nf.format(stats.due_now)})
              </Button>
              <Button
                variant="outline"
                disabled={!stats.due_now && !stats.new}
                onClick={() => setSession("all")}
                data-testid="vk-study-all"
              >
                <BookOpen className="size-4" /> {tx("cards2.flashcard")}
              </Button>
            </div>
          </section>

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title={tx("cards2.perkiraan_review_7_hari")} testid="vk-study-forecast">
              <Bars
                items={stats.forecast.map((d, i) => ({
                  key: d.date,
                  label: i === 0 ? tx("cards2.hari_ini") : dayLabel(d.date, { weekday: "short" }),
                  parts: [{ value: d.count, className: "vk-red" }],
                  title: `${dayLabel(d.date, { day: "numeric", month: "short" })}: ${tx("cards.nCards", { n: d.count })}`,
                }))}
              />
              <p className="text-muted-foreground mt-2 text-xs">{tx("cards2.hari_ini_termasuk_kartu_yang")}</p>
            </Panel>

            <Panel title={tx("cards2.status_hafalan")} testid="vk-study-status">
              {stats.total === 0 ? (
                <p className="text-muted-foreground text-sm">{tx("cards2.belum_ada_kartu")}</p>
              ) : (
                <>
                  <div className="flex h-3 overflow-hidden rounded-full">
                    {Object.entries(stats.by_status).map(([s, n]) =>
                      n ? <div key={s} className={STATUS_COLOR[s]} style={{ width: `${(n / stats.total) * 100}%` }} /> : null,
                    )}
                  </div>
                  <ul className="mt-3 grid grid-cols-2 gap-2 text-sm">
                    {Object.entries(stats.by_status).map(([s, n]) => (
                      <li key={s} className="flex items-center gap-2">
                        <span className={cn("size-2.5 rounded-full", STATUS_COLOR[s])} />
                        <span className="flex-1">{STATUS_LABEL[s] ?? s}</span>
                        <span className="font-semibold tabular-nums">{nf.format(n)}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="text-muted-foreground mt-2 text-xs">
                    {tx("cards2.status_naik_otomatis_dari_review")}
                    {stats.avg_ease !== null && tx("cards2.rata_rata_ease_sm_2", { avg_ease: stats.avg_ease })}
                  </p>
                </>
              )}
            </Panel>
          </div>

          <Panel
            title={tx("cards2.belum_dikuasai_not_mastered", { not_mastered: nf.format(stats.not_mastered) })}
            testid="vk-study-weak"
          >
            {!weak || weak.items.length === 0 ? (
              <p className="text-muted-foreground text-sm">{tx("cards2.semua_kartu_jenis_ini_sudah")}</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {weak.items.map((c) => (
                  <li key={c.id}>
                    <Link
                      href={detailHref(c)}
                      className="inline-flex items-center gap-2 rounded-xl border bg-white/80 px-3 py-1.5 text-sm hover:border-[#c62835] dark:bg-white/5"
                    >
                      <span lang="ja" className={cn("font-semibold", c.kind === "kanji" && "font-serif-jp text-lg")}>
                        {c.term}
                      </span>
                      <span className={cn("size-2 rounded-full", STATUS_COLOR[c.status])} title={STATUS_LABEL[c.status]} />
                    </Link>
                  </li>
                ))}
                {weak.total > weak.items.length && (
                  <li className="text-muted-foreground self-center text-xs">+{nf.format(weak.total - weak.items.length)} lainnya</li>
                )}
              </ul>
            )}
          </Panel>
        </>
      )}

      <Panel
        title={tx("cards2.riwayat_belajar_30_hari")}
        testid="vk-study-history"
        aside={
          history && (
            <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
              <Flame className="size-3.5 text-[#c62835]" /> {history.streak} {tx("cards2.hari_beruntun")} {history.active_days} {tx("cards2.hari_aktif")}
            </span>
          )
        }
      >
        {!history ? (
          <Skeleton className="h-32" />
        ) : history.total === 0 ? (
          <p className="text-muted-foreground text-sm">
            {tx("cards2.belum_ada_review_yang_tercatat")}
          </p>
        ) : (
          <>
            <Bars
              dense
              items={history.days.map((d) => ({
                key: d.date,
                label: dayLabel(d.date, { day: "numeric" }),
                parts: [
                  { value: d.vocabulary, className: "bg-[#c62835]" },
                  { value: d.kanji, className: "bg-[#25334a] dark:bg-[#9fb3d1]" },
                ],
                title: `${dayLabel(d.date, { day: "numeric", month: "short" })}: ${tx("cards.dayTitle", { v: d.vocabulary, k: d.kanji, c: d.correct, t: d.total })}`,
              }))}
            />
            <div className="text-muted-foreground mt-2 flex gap-4 text-xs">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-sm bg-[#c62835]" /> {tx("cards2.kosakata")}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-sm bg-[#25334a] dark:bg-[#9fb3d1]" /> Kanji
              </span>
            </div>
            <h3 className="mt-4 mb-2 text-sm font-semibold">{tx("cards2.review_terakhir")}</h3>
            <ul className="divide-y text-sm" data-testid="vk-study-recent">
              {history.recent.slice(0, 12).map((r, i) => (
                <li key={`${r.card_id}-${i}`} className="flex items-center gap-3 py-1.5">
                  <Link href={detailHref(r)} lang="ja" className="min-w-14 font-semibold hover:underline">
                    {r.term}
                  </Link>
                  <span className="text-muted-foreground flex-1 truncate" lang="ja">
                    {r.reading}
                  </span>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-xs font-medium",
                      r.grade === "again" ? "bg-rose-100 text-rose-800" : "bg-emerald-100 text-emerald-800",
                    )}
                  >
                    {GRADE_LABEL[r.grade] ?? r.grade}
                  </span>
                  <span className="text-muted-foreground w-24 text-right text-xs">
                    {tx("cards2.inDays", { n: r.interval_after })}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Panel>
    </div>
  );
}

function Tile({ icon, label, value, hint }: { icon: ReactNode; label: string; value: number | string | null; hint?: string }) {
  return (
    <article className="bg-card flex items-center gap-3 rounded-2xl border p-3.5 sm:p-4">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/85 text-[#bd252d] shadow-sm [&_svg]:size-5 dark:bg-white/10 dark:text-[#ff8f99]">
        {icon}
      </span>
      <div className="min-w-0">
        <p className="text-muted-foreground text-xs leading-tight">{label}</p>
        <p className="text-2xl font-semibold tabular-nums">
          {value === null ? "-" : typeof value === "number" ? nf.format(value) : value}
        </p>
        {hint && <p className="text-muted-foreground truncate text-[11px]">{hint}</p>}
      </div>
    </article>
  );
}

function Panel({ title, children, testid, aside }: { title: string; children: ReactNode; testid?: string; aside?: ReactNode }) {
  return (
    <section className="bg-card rounded-3xl border p-4 sm:p-5" data-testid={testid}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="flex-1 text-base font-bold text-[#a3172a] sm:text-lg dark:text-[#ffb3b9]">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Bars({
  items,
  dense,
}: {
  items: { key: string; label: string; title: string; parts: { value: number; className: string }[] }[];
  dense?: boolean;
}) {
  const { t: tx } = useI18n();
  const max = Math.max(1, ...items.map((it) => it.parts.reduce((a, p) => a + p.value, 0)));
  const gap = dense ? "gap-0.5" : "gap-2";
  return (
    <div role="img" aria-label={tx("cards2.grafik_batang")}>
      <div className={cn("flex h-32 items-end", gap)}>
        {items.map((it) => {
          const sum = it.parts.reduce((a, p) => a + p.value, 0);
          return (
            <div key={it.key} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={it.title}>
              {!dense && <span className="text-xs font-semibold tabular-nums">{sum}</span>}
              <div
                className="flex w-full max-w-14 flex-col-reverse overflow-hidden rounded-t-md"
                style={{ height: `calc(${(sum / max) * 100}% - ${dense ? 0 : 1.25}rem)` }}
              >
                {it.parts.map((p, i) =>
                  p.value ? <div key={i} className={p.className} style={{ height: `${(p.value / sum) * 100}%` }} /> : null,
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className={cn("mt-1 flex border-t pt-1", gap)}>
        {items.map((it, i) => (
          <span
            key={it.key}
            className={cn("text-muted-foreground min-w-0 flex-1 text-center", dense ? "text-[10px]" : "text-[11px]")}
          >
            {!dense || i % 5 === 0 || i === items.length - 1 ? it.label : ""}
          </span>
        ))}
      </div>
    </div>
  );
}
