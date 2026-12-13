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

const nf = new Intl.NumberFormat("id-ID");
const KIND_TABS: { kind: CardKind; label: string; ja: string }[] = [
  { kind: "vocabulary", label: "Kosakata", ja: "語彙" },
  { kind: "kanji", label: "Kanji", ja: "漢字" },
];
const GRADE_LABEL: Record<string, string> = { again: "Lupa", hard: "Sulit", good: "Ingat", easy: "Mudah" };
const STATUS_COLOR: Record<string, string> = {
  new: "bg-slate-300 dark:bg-slate-600",
  learning: "bg-amber-400",
  familiar: "bg-sky-400",
  mastered: "bg-emerald-500",
};

export const detailHref = (c: { kind: CardKind; term: string; id?: string; card_id?: string }) =>
  c.kind === "kanji" ? `/cards/kanji/${encodeURIComponent(c.term)}` : `/cards/word/${c.id ?? c.card_id}`;

function dayLabel(iso: string, opts: Intl.DateTimeFormatOptions) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString("id-ID", opts);
}

export function StudyCenter() {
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
      setError(e instanceof Error ? e.message : "Gagal memuat statistik hafalan");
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
          <ArrowLeft className="size-4" /> Kosakata &amp; Kanji
        </Link>
        <h1 className="vk-hero-shadow font-serif-jp text-3xl font-bold text-[#811c25] sm:text-4xl dark:text-[#ffd9dc]">
          Hafalan <span lang="ja">暗記</span>
        </h1>
        <p className="vk-hero-shadow max-w-2xl text-sm text-[#4b3438] dark:text-white/80">
          Jadwal spaced repetition SM-2. Kosakata dan kanji punya jadwal masing-masing, jadi review kanji tidak menggeser
          jadwal kosakata.
        </p>
      </div>

      <div className="bg-card inline-flex rounded-full border p-1" role="tablist" aria-label="Jenis kartu">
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
            {t.label} <span lang="ja">{t.ja}</span>
          </button>
        ))}
      </div>

      {error && <p className="bg-card text-destructive rounded-2xl border p-4 text-sm">{error}</p>}

      {!stats ? (
        <Skeleton className="h-40 rounded-3xl" />
      ) : (
        <>
          <section className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-6" aria-label="Statistik hafalan" data-testid="vk-study-stats">
            <Tile icon={<Target />} label="Jatuh tempo" value={stats.due_now} />
            <Tile icon={<Sparkles />} label="Belum pernah dihafal" value={stats.new} />
            <Tile icon={<Repeat />} label="Sedang dipelajari" value={stats.learning} hint="interval < 21 hari" />
            <Tile icon={<Layers />} label="Matang" value={stats.mature} hint="interval ≥ 21 hari" />
            <Tile
              icon={<TrendingUp />}
              label="Akurasi review"
              value={stats.accuracy === null ? null : `${Math.round(stats.accuracy * 100)}%`}
              hint={`${nf.format(stats.reviews_total)} review`}
            />
            <Tile icon={<CalendarClock />} label="Diulang hari ini" value={stats.reviewed_today} />
          </section>

          <section className="bg-card flex flex-col gap-3 rounded-3xl border p-4 sm:flex-row sm:items-center sm:p-5">
            <div className="flex-1 text-sm">
              <p className="font-semibold">
                {stats.total === 0
                  ? `Belum ada ${kind === "kanji" ? "kanji" : "kosakata"} di koleksimu.`
                  : stats.due_now
                    ? `${nf.format(stats.due_now)} kartu jatuh tempo sekarang.`
                    : "Tidak ada kartu yang jatuh tempo sekarang."}
              </p>
              <p className="text-muted-foreground">
                Review jatuh tempo hanya memuat kartu yang jadwalnya sudah tiba. Flashcard menambahkan kartu baru setelahnya.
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
                <BookOpen className="size-4" /> Flashcard
              </Button>
            </div>
          </section>

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="Perkiraan review 7 hari" testid="vk-study-forecast">
              <Bars
                items={stats.forecast.map((d, i) => ({
                  key: d.date,
                  label: i === 0 ? "Hari ini" : dayLabel(d.date, { weekday: "short" }),
                  parts: [{ value: d.count, className: "vk-red" }],
                  title: `${dayLabel(d.date, { day: "numeric", month: "short" })}: ${d.count} kartu`,
                }))}
              />
              <p className="text-muted-foreground mt-2 text-xs">&ldquo;Hari ini&rdquo; termasuk kartu yang sudah terlambat.</p>
            </Panel>

            <Panel title="Status hafalan" testid="vk-study-status">
              {stats.total === 0 ? (
                <p className="text-muted-foreground text-sm">Belum ada kartu.</p>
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
                    Status naik otomatis dari review (dikuasai saat interval mencapai 21 hari, kembali ke &ldquo;sedang dipelajari&rdquo;
                    kalau lupa). Kamu tetap bisa mengubahnya manual.
                    {stats.avg_ease !== null && ` Rata-rata ease SM-2: ${stats.avg_ease}.`}
                  </p>
                </>
              )}
            </Panel>
          </div>

          <Panel
            title={`Belum dikuasai (${nf.format(stats.not_mastered)})`}
            testid="vk-study-weak"
          >
            {!weak || weak.items.length === 0 ? (
              <p className="text-muted-foreground text-sm">Semua kartu jenis ini sudah dikuasai, atau koleksimu masih kosong.</p>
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
        title="Riwayat belajar 30 hari"
        testid="vk-study-history"
        aside={
          history && (
            <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
              <Flame className="size-3.5 text-[#c62835]" /> {history.streak} hari beruntun · {history.active_days} hari aktif
            </span>
          )
        }
      >
        {!history ? (
          <Skeleton className="h-32" />
        ) : history.total === 0 ? (
          <p className="text-muted-foreground text-sm">
            Belum ada review yang tercatat. Riwayat mulai terisi setelah kamu menilai kartu di flashcard.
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
                title: `${dayLabel(d.date, { day: "numeric", month: "short" })}: ${d.vocabulary} kosakata, ${d.kanji} kanji, ${d.correct}/${d.total} ingat`,
              }))}
            />
            <div className="text-muted-foreground mt-2 flex gap-4 text-xs">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-sm bg-[#c62835]" /> Kosakata
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-sm bg-[#25334a] dark:bg-[#9fb3d1]" /> Kanji
              </span>
            </div>
            <h3 className="mt-4 mb-2 text-sm font-semibold">Review terakhir</h3>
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
                    lagi {r.interval_after} hari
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
  const max = Math.max(1, ...items.map((it) => it.parts.reduce((a, p) => a + p.value, 0)));
  const gap = dense ? "gap-0.5" : "gap-2";
  return (
    <div role="img" aria-label="Grafik batang">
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
