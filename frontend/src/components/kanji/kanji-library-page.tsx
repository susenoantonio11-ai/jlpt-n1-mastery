"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { localizeAttribution } from "@/lib/i18n/server-text";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Bookmark, BookOpen, CheckCircle2, Download, Info, LayoutGrid, Languages, PenLine, Search, Star, TrendingUp } from "lucide-react";
import { BrushLine, VkOrnaments } from "@/components/cards/vk-dashboard";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import {
  KANJI_CHANGED_EVENT,
  KANJI_LEVELS,
  kanjiCardListSchema,
  kanjiOverviewSchema,
  levelLabel,
  notifyKanjiChanged,
  shortMeaning,
  STATUS_LABEL,
  STATUS_ORDER,
  translateOutSchema,
  type KanjiCard,
  type KanjiOverview,
} from "@/lib/kanji-library-schemas";
import { cn } from "@/lib/utils";
import { AiBadge, KanjiDetailPanel, StatusPill } from "./kanji-detail-panel";
import { KanjiPractice, PRACTICE_TABS, type PracticeMode } from "./kanji-practice";
import { tNow, useI18n } from "@/lib/i18n/auth-i18n";
import { localizedList } from "@/lib/i18n/runtime";

type View = "list" | PracticeMode;
const VIEWS: { key: View; label: string; icon: typeof LayoutGrid }[] = [
  ...localizedList("kanji.view", "key", [{ key: "list" as View, icon: LayoutGrid }]),
  ...PRACTICE_TABS,
];
const STROKES = [
  { v: "", label: "" },
  ...localizedList("kanji.stroke", "v", [{ v: "1-4" }, { v: "5-8" }, { v: "9-12" }, { v: "13-16" }, { v: "17-64" }]),
];
const PAGE_SIZE = 60;
const nf = new Intl.NumberFormat("id-ID");

const lgQuery = "(min-width: 1024px)";
function useIsLg() {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(lgQuery);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(lgQuery).matches,
    () => true,
  );
}

function Stat({ icon, label, value, note, progress, testid }: { icon: React.ReactNode; label: string; value: string | undefined; note?: string; progress?: number; testid: string }) {
  return (
    <article className="bg-card flex items-center gap-3 rounded-3xl border p-3 sm:gap-4 sm:p-4">
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/85 text-[#bd252d] shadow-sm sm:size-14 dark:bg-white/10 dark:text-[#ffb3b9]">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-muted-foreground text-xs sm:text-sm">{label}</p>
        {value === undefined ? (
          <Skeleton className="mt-1 h-7 w-14" />
        ) : (
          <p className="text-2xl leading-tight font-bold sm:text-[28px]" data-testid={testid}>
            {value}
          </p>
        )}
        {progress !== undefined && (
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#f1d6cb]/70 dark:bg-white/10">
            <div className="vk-red h-full rounded-full" style={{ width: `${Math.min(100, progress)}%` }} />
          </div>
        )}
        {note && <p className="text-muted-foreground truncate text-[11px]">{note}</p>}
      </div>
    </article>
  );
}

function KanjiTile({ k, active, onOpen }: { k: KanjiCard; active: boolean; onOpen: () => void }) {
  const { t: tx } = useI18n();
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="kanji-card"
      data-char={k.character}
      aria-pressed={active}
      className={cn(
        "bg-card group flex flex-col rounded-3xl border p-3 text-left transition-shadow hover:shadow-md",
        active && "border-[#bd252d] ring-2 ring-[#bd252d]/30",
      )}
    >
      <div className="flex items-start justify-between gap-1">
        <span lang="ja" className="font-serif-jp text-4xl leading-none sm:text-5xl">
          {k.character}
        </span>
        <span className="rounded-full bg-[#fdeceb] px-2 py-0.5 text-[10px] font-semibold text-[#a3172a] dark:bg-white/10 dark:text-[#ffb3b9]">{levelLabel(k.level)}</span>
      </div>
      <p className="mt-2 line-clamp-1 text-sm font-medium" title={k.meanings_en.join(", ")}>
        {shortMeaning(k)}
        {k.meaning_id_origin === "ai_generated" && <span className="sr-only"> {tx("kj.arti_ai_perlu_dicek")}</span>}
      </p>
      <p lang="ja" className="text-muted-foreground line-clamp-1 text-xs">
        音 {k.onyomi.slice(0, 2).join("、") || "-"}
      </p>
      <p lang="ja" className="text-muted-foreground line-clamp-1 text-xs">
        訓 {k.kunyomi.slice(0, 2).join("、") || "-"}
      </p>
      <div className="mt-auto flex items-center justify-between gap-1 pt-2">
        <span className="text-muted-foreground inline-flex items-center gap-1 text-[11px]">
          <PenLine className="size-3" /> {k.stroke_count ?? "?"}
        </span>
        <span className="flex items-center gap-1">
          {k.status !== "not_started" && <StatusPill status={k.status} className="max-sm:hidden" />}
          {k.bookmarked && <Bookmark className="size-3.5 fill-[#bd252d] text-[#bd252d]" aria-label={tx("kj.ditandai")} />}
        </span>
      </div>
    </button>
  );
}

export function KanjiLibraryPage() {
  const { t: tx } = useI18n();
  const { t: tr, locale } = useI18n();
  const pathname = usePathname();
  const params = useSearchParams();
  const isLg = useIsLg();
  const level = Number(params.get("level") ?? 5);
  const view = (params.get("view") as View | null) ?? "list";
  const selected = params.get("kanji");
  const q = params.get("q") ?? "";
  const status = params.get("status") ?? "";
  const category = params.get("category") ?? "";
  const strokes = params.get("strokes") ?? "";
  const sort = params.get("sort") ?? "frequency";
  const bm = params.get("bm") === "1";
  const page = Number(params.get("page") ?? 1);

  const [overview, setOverview] = useState<KanjiOverview | null>(null);
  const [list, setList] = useState<{ items: KanjiCard[]; total: number } | null>(null);
  const [qInput, setQInput] = useState(q);
  const [tick, setTick] = useState(0);
  const [translating, setTranslating] = useState(false);

  const setParam = useCallback(
    (patch: Record<string, string | null>, resetPage = true) => {
      // history.replaceState memperbarui URL seketika (dan tetap tersinkron dengan useSearchParams di Next),
      // jadi dua perubahan filter beruntun tidak saling menimpa
      const p = new URLSearchParams(window.location.search);
      for (const [key, v] of Object.entries(patch)) {
        if (v === null || v === "") p.delete(key);
        else p.set(key, v);
      }
      if (resetPage && !("page" in patch)) p.delete("page");
      window.history.replaceState(null, "", `${pathname}?${p}`);
    },
    [pathname],
  );

  useEffect(() => {
    const on = () => setTick((t) => t + 1);
    window.addEventListener(KANJI_CHANGED_EVENT, on);
    return () => window.removeEventListener(KANJI_CHANGED_EVENT, on);
  }, []);

  useEffect(() => {
    api("/kanji-library/overview", kanjiOverviewSchema)
      .then(setOverview)
      .catch((e) => toast.error(e instanceof Error ? e.message : tNow("kj.gagal_memuat_ringkasan")));
  }, [tick]);

  // Pencarian ditunda sebentar supaya tidak memanggil API di setiap ketukan
  useEffect(() => {
    if (qInput === q) return;
    const t = setTimeout(() => setParam({ q: qInput.trim() || null }), 300);
    return () => clearTimeout(t);
  }, [qInput, q, setParam]);

  useEffect(() => {
    if (view !== "list") return;
    let alive = true;
    const p = new URLSearchParams({ level: String(q ? -1 : level), sort, page: String(page), page_size: String(PAGE_SIZE) });
    if (q) p.set("q", q);
    if (status) p.set("status", status);
    if (category) p.set("category", category);
    if (bm) p.set("bookmarked", "true");
    if (strokes) {
      const [a, b] = strokes.split("-");
      p.set("strokes_min", a);
      p.set("strokes_max", b);
    }
    api(`/kanji-library/kanji?${p}`, kanjiCardListSchema)
      .then((r) => alive && setList({ items: r.items, total: r.total }))
      .catch((e) => alive && toast.error(e instanceof Error ? e.message : tNow("kj.gagal_memuat_kanji")));
    return () => {
      alive = false;
    };
  }, [view, level, q, status, category, strokes, sort, bm, page, tick]);

  const levelStat = overview?.levels.find((l) => l.level === level);
  const pages = list ? Math.max(1, Math.ceil(list.total / PAGE_SIZE)) : 1;
  const missingId = list?.items.some((k) => !k.meaning_id);

  const translateLevel = async () => {
    setTranslating(true);
    try {
      const r = await api(`/kanji-library/translate?level=${level}`, translateOutSchema, { method: "POST" });
      toast.success(tx("kj.filled_arti_indonesia_diisi_ai", { filled: r.filled, remaining: r.remaining, level: levelLabel(level) }));
      notifyKanjiChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("kj.gagal_menerjemahkan"));
    } finally {
      setTranslating(false);
    }
  };

  const open = (ch: string) => setParam({ kanji: ch }, false);
  const close = () => setParam({ kanji: null }, false);

  return (
    <div className="manabi-glass manabi-omatsuri manabi-kanji relative" data-testid="kanji-library">
      {/* Kuil Shinto musim gugur: 40% atas pemandangan tajam (pendeta menulis kanji), 60% bawah blur untuk konten */}
      <SceneBackdrop theme="kanji-shrine" />
      <VkOrnaments />

      {/* Hero tanpa kotak seperti Grammar Library supaya pemandangan tidak tertutup */}
      <header className="mb-6 pt-[150px] sm:pt-[230px] lg:pt-[calc((100vw-var(--sb-width))*0.25-3.5rem)]">
        <div className="min-w-0">
          <div className="flex items-center gap-4">
            <span aria-hidden className="vk-red grid size-16 shrink-0 place-items-center rounded-2xl text-white sm:size-[76px]">
              <BookOpen className="size-8 sm:size-9" />
            </span>
            <div className="min-w-0 [text-shadow:0_1px_3px_rgb(0_0_0/0.6),0_2px_14px_rgb(40_14_20/0.65)]">
              <h1 className="font-serif text-[26px] leading-tight font-semibold whitespace-nowrap text-white sm:text-[42px]">{tr("hero.kanji.title")}</h1>
              <p lang={locale === "ja" ? "en" : "ja"} data-testid="kanji-title-ja" className="flex items-center gap-3 text-[#ffe4e8]">
                <span className="font-serif-jp text-lg tracking-[0.12em] whitespace-nowrap sm:text-xl">{tr("hero.kanji.sub")}</span>
                <BrushLine className="h-3 w-16 shrink-0 sm:w-32" />
              </p>
            </div>
          </div>
          <p className="mt-3 max-w-xl text-sm font-medium text-white/95 [text-shadow:0_1px_3px_rgb(0_0_0/0.6),0_2px_12px_rgb(40_14_20/0.55)]">
            {tr("hero.kanji.desc")}
          </p>
        </div>
      </header>

      <div className="mb-3 grid grid-cols-3 gap-2 sm:grid-cols-6" role="tablist" aria-label={tx("kj.level_jlpt")} data-testid="level-tabs">
        {KANJI_LEVELS.map((n) => {
          const s = overview?.levels.find((l) => l.level === n);
          return (
            <button
              key={n}
              type="button"
              role="tab"
              aria-selected={level === n}
              data-testid={`level-${n === 0 ? "outside" : `n${n}`}`}
              onClick={() => setParam({ level: String(n), kanji: null, q: null })}
              className={cn(
                "rounded-2xl border-2 px-1 py-2 text-base font-semibold shadow-xs transition-colors sm:text-lg",
                level === n ? "vk-red border-transparent text-white" : "bg-card border-transparent hover:border-[#f1d6cb]",
              )}
            >
              {n === 0 ? <span className="text-sm sm:text-base">{tx("kj.di_luar_daftar")}</span> : `N${n}`}
              <span className={cn("block text-[11px] font-normal", level === n ? "text-white/85" : "text-muted-foreground")}>{s ? tx("kj.total_kanji", { total: nf.format(s.total) }) : "..."}</span>
            </button>
          );
        })}
      </div>

      <section className="bg-card mb-5 rounded-3xl border p-3 sm:p-4" data-testid="level-summary" aria-label={tx("kj.ringkasan_level", { level: levelLabel(level) })}>
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          {(
            [
              [tx("kj.jumlah_kanji"), levelStat?.total, "lvl-total"],
              [tx("kj.sudah_dipelajari"), levelStat?.studied, "lvl-studied"],
              [tx("kj.belum_dipelajari"), levelStat?.not_studied, "lvl-not-studied"],
            ] as const
          ).map(([label, v, id]) => (
            <div key={id}>
              <p className="text-muted-foreground text-xs">{label}</p>
              <p className="text-xl font-bold" data-testid={id}>
                {v === undefined ? "..." : nf.format(v)}
              </p>
            </div>
          ))}
          <div>
            <p className="text-muted-foreground text-xs">{tx("kj.progress_dikuasai")}</p>
            <p className="text-xl font-bold" data-testid="lvl-progress">
              {levelStat ? `${levelStat.progress_pct.toLocaleString("id-ID")}%` : "..."}
            </p>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#f1d6cb]/70 dark:bg-white/10">
              <div className="vk-red h-full rounded-full" style={{ width: `${Math.min(100, levelStat?.progress_pct ?? 0)}%` }} />
            </div>
          </div>
        </div>
        <p className="text-muted-foreground mt-3 flex items-start gap-1.5 text-xs" data-testid="level-note">
          <Info className="mt-0.5 size-3.5 shrink-0" />
          {level === 0
            ? tx("kj.kanji_j_y_dan_kanji")
            : overview?.level_note}
        </p>
      </section>

      <div className="mb-5 grid grid-cols-2 gap-1 rounded-full border border-white/80 bg-[#fff9f4]/80 p-1 shadow-sm backdrop-blur max-md:rounded-3xl md:grid-cols-4 dark:border-white/10 dark:bg-[#24181c]/80" role="tablist" aria-label={tx("kj.mode_kanji_library")}>
        {VIEWS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={view === key}
            data-testid={`view-${key}`}
            onClick={() => setParam({ view: key === "list" ? null : key, kanji: null, qs: null })}
            className={cn(
              "flex items-center justify-center gap-1.5 rounded-full px-2 py-2.5 text-[13px] font-medium whitespace-nowrap transition-colors sm:gap-2 sm:px-3 sm:text-base",
              view === key ? "vk-red text-white shadow" : "text-[#4a3a40] hover:bg-white/70 dark:text-[#f6ecee] dark:hover:bg-white/10",
            )}
          >
            <Icon className="size-4 shrink-0 sm:size-5" /> {label}
          </button>
        ))}
      </div>

      {view === "list" ? (
        <>
          <div className="bg-card mb-4 flex flex-wrap items-center gap-2 rounded-3xl border p-3" data-testid="kanji-toolbar">
            <div className="relative min-w-44 flex-1 basis-full sm:basis-auto">
              <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
              <Input
                className="h-10 rounded-full pl-9"
                placeholder={tx("kj.cari_kanji_arti_on_yomi")}
                value={qInput}
                onChange={(e) => setQInput(e.target.value)}
                data-testid="kanji-search"
                aria-label={tx("kj.cari_kanji")}
              />
            </div>
            <select aria-label={tx("kj.status")} data-testid="filter-status" className="h-10 rounded-full border px-3 text-sm" value={status} onChange={(e) => setParam({ status: e.target.value })}>
              <option value="">{tx("kj.status_semua")}</option>
              {STATUS_ORDER.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
            <select aria-label={tx("kj.jumlah_goresan")} data-testid="filter-strokes" className="h-10 rounded-full border px-3 text-sm" value={strokes} onChange={(e) => setParam({ strokes: e.target.value })}>
              {STROKES.map((s) => (
                <option key={s.v} value={s.v}>
                  {s.v ? tr("kanji.strokeLabel", { label: s.label }) : tr("kanji.stroke.all")}
                </option>
              ))}
            </select>
            <select aria-label={tx("kj.kategori")} data-testid="filter-category" className="h-10 rounded-full border px-3 text-sm" value={category} onChange={(e) => setParam({ category: e.target.value })}>
              <option value="">{tx("kj.kategori_semua")}</option>
              <option value="jouyou">Jōyō</option>
              <option value="jinmeiyou">{tx("kj.jinmeiy")}</option>
              <option value="other">{tx("kj.lainnya")}</option>
            </select>
            <select aria-label={tx("kj.urutkan")} data-testid="sort" className="h-10 rounded-full border px-3 text-sm" value={sort} onChange={(e) => setParam({ sort: e.target.value === "frequency" ? null : e.target.value })}>
              <option value="frequency">{tx("kj.urut_frekuensi")}</option>
              <option value="strokes">{tx("kj.urut_goresan_sedikit")}</option>
              <option value="strokes_desc">{tx("kj.urut_goresan_banyak")}</option>
            </select>
            <Button
              variant={bm ? "default" : "outline"}
              className={cn("h-10", bm && "vk-red border-transparent text-white")}
              aria-pressed={bm}
              data-testid="filter-bookmark"
              onClick={() => setParam({ bm: bm ? null : "1" })}
            >
              <Bookmark className={cn("size-4", bm && "fill-current")} /> {tx("kj.bookmark")}
            </Button>
          </div>

          {q && (
            <p className="text-muted-foreground mb-2 text-xs" data-testid="search-scope">
              {tx("kj.pencarian")}{q}{tx("kj.mencakup_semua_level")}
            </p>
          )}

          <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-4", selected && isLg && "lg:grid-cols-[minmax(0,1fr)_400px]")}>
            <div className="min-w-0">
              {!list ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                  {Array.from({ length: 10 }, (_, i) => (
                    <Skeleton key={i} className="h-40 rounded-3xl" />
                  ))}
                </div>
              ) : list.items.length === 0 ? (
                <p className="bg-card text-muted-foreground rounded-3xl border p-8 text-center text-sm" data-testid="kanji-empty">
                  {tx("kj.tidak_ada_kanji_yang_cocok")}
                </p>
              ) : (
                <div className={cn("grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4", selected && isLg ? "xl:grid-cols-4" : "lg:grid-cols-5 xl:grid-cols-6")} data-testid="kanji-grid">
                  {list.items.map((k) => (
                    <KanjiTile key={k.character} k={k} active={k.character === selected} onOpen={() => open(k.character)} />
                  ))}
                </div>
              )}

              {list && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="text-muted-foreground" data-testid="kanji-count">
                    {nf.format(list.total)} {tx("kj.kanji_halaman")} {tx("common.xOfY", { x: page, y: pages })}
                  </span>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {missingId && !q && (
                      <Button size="sm" variant="outline" disabled={translating} onClick={translateLevel} data-testid="translate-level" title={tx("kj.memakai_kuota_ai_maksimal_20")}>
                        <Languages className="size-4" /> {tx("kj.lengkapi_arti_indonesia_ai")}
                      </Button>
                    )}
                    <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setParam({ page: String(page - 1) })}>
                      {tx("kj.sebelumnya")}
                    </Button>
                    <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setParam({ page: String(page + 1) })} data-testid="next-page">
                      {tx("kj.berikutnya")}
                    </Button>
                  </div>
                </div>
              )}
              {list?.items.some((k) => k.meaning_id_origin === "ai_generated") && (
                <p className="text-muted-foreground mt-2 flex items-center gap-1.5 text-[11px]">
                  <AiBadge /> {tx("kj.arti_indonesia_diterjemahkan_ai_dari")}
                </p>
              )}
            </div>

            {selected && isLg && (
              <div className="lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:self-start lg:overflow-y-auto">
                <KanjiDetailPanel char={selected} onClose={close} />
              </div>
            )}
          </div>
        </>
      ) : (
        <KanjiPractice mode={view} level={level} quizSource={params.get("qs") === "wrong" ? "wrong" : undefined} />
      )}

      <Sheet open={!!selected && !isLg && view === "list"} onOpenChange={(o) => !o && close()}>
        <SheetContent side="bottom" className="manabi-omatsuri manabi-kanji max-h-[88vh] w-full max-w-[100vw] overflow-x-hidden overflow-y-auto rounded-t-3xl p-3">
          <SheetTitle className="sr-only">{tx("kj.detail_kanji")}</SheetTitle>
          {selected && <KanjiDetailPanel char={selected} className="border-0 p-1 shadow-none" />}
        </SheetContent>
      </Sheet>

      {/* 4 statistik di bawah seperti halaman lain. Semua angka dari /kanji-library/overview (kanji berlevel N5-N1). */}
      <section className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="stats" aria-label={tx("kj.statistik_kanji_library")}>
        <Stat icon={<BookOpen className="size-6" />} label={tx("kj.total_kanji2")} testid="stat-total" value={overview ? nf.format(overview.total) : undefined} note={overview ? tx("kj.n5_sampai_n1_outside_total", { outside_total: nf.format(overview.outside_total) }) : undefined} />
        <Stat
          icon={<CheckCircle2 className="size-6" />}
          label={tx("kj.sudah_dipelajari2")}
          testid="stat-studied"
          value={overview ? nf.format(overview.studied) : undefined}
          note={overview ? tx("kj.mastered_dikuasai_review_perlu_diulang", { mastered: nf.format(overview.mastered), review: nf.format(overview.review) }) : undefined}
        />
        <Stat icon={<Star className="size-6" />} label={tx("kj.bookmark")} testid="stat-bookmark" value={overview ? nf.format(overview.bookmarked) : undefined} note={tx("kj.kanji_yang_kamu_tandai")} />
        <Stat
          icon={<TrendingUp className="size-6" />}
          label={tx("kj.progress_belajar")}
          testid="stat-progress"
          value={overview ? `${overview.progress_pct.toLocaleString("id-ID")}%` : undefined}
          progress={overview?.progress_pct}
          note={tx("kj.kanji_dikuasai_dari_total")}
        />
      </section>

      <div className="mt-6 flex flex-wrap items-start justify-between gap-3">
        <p className="text-muted-foreground max-w-3xl text-[11px] leading-snug" data-testid="attribution">
          {localizeAttribution(overview?.attribution)}
        </p>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" asChild>
            <a href={`/api/v1/kanji-library/export?format=csv&level=${level}`} data-testid="export-csv">
              <Download className="size-4" /> CSV {levelLabel(level)}
            </a>
          </Button>
          <Button size="sm" variant="outline" asChild>
            <a href={`/api/v1/kanji-library/export?format=json&level=${level}`}>
              <Download className="size-4" /> JSON
            </a>
          </Button>
        </div>
      </div>
    </div>
  );
}
