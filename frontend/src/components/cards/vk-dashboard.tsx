"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import {
  ArrowRight,
  BarChart3,
  Bookmark,
  BookOpen,
  BookOpenText,
  Layers,
  ListChecks,
  Repeat,
  Target,
  Volume2,
  Zap,
} from "lucide-react";
import { LEAF_PATH } from "@/components/theme/momiji-leaves";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { cardListSchema, type CardStats } from "@/lib/card-schemas";
import { kanjiDetailSchema, type KanjiDetail } from "@/lib/library-schemas";
import { speakJa } from "@/lib/speech";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/auth-i18n";
import { wordListSchema, type VocabWord } from "@/lib/vocab-schemas";

export const VK_LEVELS = [5, 4, 3, 2, 1] as const;
const nf = new Intl.NumberFormat("id-ID");

/* ---------- Header ---------- */

export function VkHero() {
  const { t, locale } = useI18n();
  return (
    <header className="pt-24 pb-5 sm:pt-32 lg:pt-[clamp(6rem,11vw,10rem)]">
      <div className="flex items-center gap-4">
        <div
          aria-hidden
          className="vk-red font-serif-jp relative grid size-16 shrink-0 rounded-2xl text-white sm:size-[76px]"
        >
          <span className="absolute top-2 left-2.5 text-2xl leading-none sm:text-[28px]">あ</span>
          <span className="absolute right-2.5 bottom-2 text-2xl leading-none sm:text-[28px]">漢</span>
        </div>
        <div className="vk-hero-shadow min-w-0">
          <h1 className="font-serif text-3xl leading-tight font-semibold text-[#2a1a22] sm:text-[42px] dark:text-white">
            {t("hero.cards.title")}
          </h1>
          <p className="flex items-center gap-3 text-[#a3172a] dark:text-[#ffb3b9]" lang={locale === "ja" ? "en" : "ja"}>
            <span className="font-serif-jp text-lg tracking-[0.12em] sm:text-xl">{t("hero.cards.sub")}</span>
            <BrushLine className="h-3 w-24 sm:w-32" />
          </p>
        </div>
      </div>
      <p className="vk-hero-shadow mt-3 max-w-2xl text-sm font-medium text-[#3a2a30] dark:text-white/85">
        {t("hero.cards.desc")}
      </p>
    </header>
  );
}

export function BrushLine({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 160 14" className={className} aria-hidden preserveAspectRatio="none">
      <path
        d="M2 9 C30 5 60 4 92 5 C118 6 140 7 158 4 C150 9 126 11 98 10 C66 9 34 11 4 12 Z"
        fill="#c0252f"
        opacity="0.9"
      />
    </svg>
  );
}

/* ---------- Statistik ---------- */

export function VkStats({ stats }: { stats: CardStats | null }) {
  const { t: tx } = useI18n();
  const items: { label: string; value?: number; icon: ReactNode; sub?: ReactNode }[] = [
    {
      label: tx("cards.kosakata_tersimpan"),
      value: stats?.vocabulary,
      icon: <BookOpen className="size-6" strokeWidth={1.8} />,
      sub: stats && <span className="text-emerald-700 dark:text-emerald-400">+{nf.format(stats.vocabulary_week)} {tx("cards.minggu_ini")}</span>,
    },
    {
      label: tx("cards.kanji_tersimpan"),
      value: stats?.kanji,
      icon: <span className="font-serif-jp text-2xl font-semibold">漢</span>,
      sub: stats && <span className="text-emerald-700 dark:text-emerald-400">+{nf.format(stats.kanji_week)} {tx("cards.minggu_ini")}</span>,
    },
    {
      label: tx("cards.jatuh_tempo"),
      value: stats?.due_now,
      icon: <Target className="size-6" strokeWidth={1.8} />,
      sub: stats && (
        <span className="text-[#a3172a] dark:text-[#ffb3b9]">+{nf.format(stats.due_next_24h)} {tx("cards.kartu_dalam_24_jam")}</span>
      ),
    },
    {
      label: tx("cards.belum_pernah_dihafal"),
      value: stats?.new,
      icon: <Zap className="size-6" strokeWidth={1.8} />,
      sub: stats && <span className="text-muted-foreground">{nf.format(stats.reviewed_today)} {tx("cards.diulang_hari_ini")}</span>,
    },
  ];
  return (
    <section aria-label={tx("cards.statistik_hafalan")} className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4" data-testid="vk-stats">
      {items.map((it) => (
        <article key={it.label} className="bg-card flex items-center gap-3 rounded-2xl border p-3.5 sm:gap-4 sm:p-5">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/85 text-[#bd252d] shadow-sm sm:size-12 dark:bg-white/10 dark:text-[#ff8f99]">
            {it.icon}
          </span>
          <div className="min-w-0">
            <p className="text-muted-foreground text-xs leading-tight sm:text-sm">{it.label}</p>
            <p className="text-2xl font-semibold tabular-nums sm:text-[28px]">
              {it.value === undefined ? "-" : nf.format(it.value)}
            </p>
            {it.sub && <p className="truncate text-[11px] font-medium sm:text-xs">{it.sub}</p>}
          </div>
        </article>
      ))}
    </section>
  );
}

/* ---------- Filter level ---------- */

export function LevelPills({ level, onChange }: { level: number | null; onChange: (l: number | null) => void }) {
  const { t: tx } = useI18n();
  const opts: (number | null)[] = [null, ...VK_LEVELS];
  return (
    <div role="radiogroup" aria-label={tx("cards.filter_level_jlpt")} className="flex gap-2 overflow-x-auto pb-1 lg:pb-0">
      {opts.map((l) => {
        const on = level === l;
        return (
          <button
            key={l ?? "all"}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(l)}
            className={cn(
              "flex h-11 shrink-0 items-center gap-2 rounded-full border px-5 text-sm font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-[#bd252d]/40 focus-visible:outline-none",
              l === null && "px-6 sm:px-9",
              on ? "vk-red border-transparent text-white" : "bg-card hover:text-[#bd252d] sm:px-7",
            )}
          >
            {l === null && <BookOpenText className="size-4" />}
            {l === null ? tx("cards.semua") : `N${l}`}
          </button>
        );
      })}
    </div>
  );
}

/* ---------- Panel ---------- */

function Panel({
  icon,
  title,
  desc,
  onAll,
  children,
  testid,
}: {
  icon: string;
  title: ReactNode;
  desc: string;
  onAll: () => void;
  children: ReactNode;
  testid: string;
}) {
  const { t: tx } = useI18n();
  return (
    <section className="bg-card flex flex-col rounded-3xl border p-4 sm:p-5" data-testid={testid}>
      <div className="mb-4 flex items-start gap-3">
        <span aria-hidden className="vk-red font-serif-jp grid size-11 shrink-0 place-items-center rounded-xl text-2xl text-white">
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-bold text-[#a3172a] dark:text-[#ffb3b9]">{title}</h2>
          <p className="text-muted-foreground hidden text-xs sm:block sm:text-sm">{desc}</p>
        </div>
        <button
          type="button"
          onClick={onAll}
          className="flex shrink-0 items-center gap-1.5 rounded-full border bg-white/90 px-3.5 py-2 text-xs font-semibold text-[#a3172a] shadow-sm hover:bg-white sm:text-sm dark:bg-white/10 dark:text-[#ffb3b9]"
        >
          {tx("cards.lihat_semua")} <ArrowRight className="size-4" />
        </button>
      </div>
      <div className="flex-1 rounded-2xl border bg-white/70 p-4 dark:bg-white/5">{children}</div>
    </section>
  );
}

function LevelTag({ level, estimated }: { level: number | null; estimated: boolean }) {
  const { t: tx } = useI18n();
  if (!level) return null;
  return (
    <span
      className="rounded-lg bg-[#f9dcd7] px-2.5 py-1 text-xs font-bold text-[#bd252d] dark:bg-[#bd252d]/25 dark:text-[#ffb3b9]"
      title={estimated ? tx("cards.level_perkiraan_jlpt_tidak_merilis") : tx("cards.level_yang_kamu_tetapkan")}
    >
      N{level}
    </span>
  );
}

function Highlight({ text, term }: { text: string; term: string }) {
  const i = term ? text.indexOf(term) : -1;
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <span className="font-semibold text-[#bd252d] dark:text-[#ff8f99]">{term}</span>
      {text.slice(i + term.length)}
    </>
  );
}

/** Muat satu data untuk `path`. `version` dinaikkan halaman saat koleksi berubah agar dimuat ulang. */
function useLatest<T>(path: string, version: number, load: (path: string) => Promise<T | null>) {
  const key = `${path}|${version}`;
  const [state, setState] = useState<{ key: string; value: T | null; error: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    load(path)
      .then((value) => live && setState({ key, value, error: false }))
      .catch(() => live && setState({ key, value: null, error: true }));
    return () => {
      live = false;
    };
  }, [key, path, load]);
  return state && state.key === key ? state : null;
}

async function loadWord(path: string): Promise<VocabWord | null> {
  const r = await api(path, wordListSchema);
  return r.items[0] ?? null;
}

async function loadKanji(path: string): Promise<KanjiDetail | null> {
  const r = await api(path, cardListSchema);
  const c = r.items[0];
  if (!c) return null;
  return api(`/library/kanji/${encodeURIComponent(c.term)}`, kanjiDetailSchema);
}

function query(base: string, level: number | null, q: string) {
  const sp = new URLSearchParams(base);
  if (level) sp.set("level", String(level));
  if (q) sp.set("q", q);
  return sp;
}

/** Kosakata terbaru di koleksi (data asli dari /vocab/my), mengikuti filter level dan pencarian. */
export function FeaturedVocab({
  level,
  q,
  version,
  onAll,
}: {
  level: number | null;
  q: string;
  version: number;
  onAll: () => void;
}) {
  const { t: tx } = useI18n();
  const state = useLatest(`/vocab/my?${query("limit=1&sort=recent", level, q)}`, version, loadWord);
  const w = state?.value ?? null;
  return (
    <Panel
      icon="あ"
      title={tx("cards.kosakata")}
      desc={tx("cards.kosakata_terbaru_di_koleksimu_dengan")}
      onAll={onAll}
      testid="vk-vocab-panel"
    >
      {state === null ? (
        <Skeleton className="h-28" />
      ) : state.error ? (
        <p className="text-muted-foreground text-sm">{tx("cards.gagal_memuat_kosakata")}</p>
      ) : !w ? (
        <EmptyHint level={level} q={q} kind="vocabulary" href="/library/vocabulary" cta={tx("cards.buka_master_kotoba")} />
      ) : (
        <div className="flex gap-3 sm:gap-4">
          <button
            type="button"
            onClick={() => speakJa(w.term)}
            aria-label={tx("cards.dengarkan_term", { term: w.term })}
            title={tx("cards.dengarkan_suara_sintetis_browser_bukan")}
            className="grid size-11 shrink-0 place-items-center rounded-full border bg-white text-[#30202a] shadow-sm hover:text-[#bd252d] dark:bg-white/10 dark:text-white"
          >
            <Volume2 className="size-5" />
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
              <div lang="ja">
                {w.card_id ? (
                  <Link
                    href={`/cards/word/${w.card_id}`}
                    className="font-jp text-2xl font-semibold hover:text-[#bd252d]"
                    data-testid="vk-vocab-link"
                  >
                    {w.term}
                  </Link>
                ) : (
                  <p className="font-jp text-2xl font-semibold">{w.term}</p>
                )}
                {w.reading && w.reading !== w.term && <p className="text-muted-foreground text-sm">{w.reading}</p>}
              </div>
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-sm">
                <LevelTag level={w.jlpt_level} estimated={w.level_source !== "user"} />
                <span className="min-w-0">
                  {w.category_label && <span lang="ja">【{w.category_label.replace(/^.*\(|\).*$/g, "")}】</span>}
                  {[w.meanings_en.slice(0, 2).join(", "), w.meaning_id].filter(Boolean).join(" / ") || "-"}
                </span>
              </div>
            </div>
            <div className="mt-3 border-t pt-3">
              {w.example ? (
                <>
                  <p lang="ja" className="font-jp text-base sm:text-lg">
                    <Highlight text={w.example.ja} term={w.term} />
                  </p>
                  {w.example.reading && (
                    <p lang="ja" className="text-muted-foreground text-xs">
                      {w.example.reading}
                    </p>
                  )}
                  {(w.example.id || w.example.en) && (
                    <p className="mt-1 text-sm">{w.example.id || w.example.en}</p>
                  )}
                </>
              ) : (
                <p className="text-muted-foreground text-sm">{tx("cards.belum_ada_contoh_kalimat_untuk")}</p>
              )}
            </div>
          </div>
        </div>
      )}
    </Panel>
  );
}

/** Kanji terbaru di koleksi, data bacaan dan jumlah coretan dari referensi KANJIDIC2. */
export function FeaturedKanji({
  level,
  q,
  version,
  onAll,
}: {
  level: number | null;
  q: string;
  version: number;
  onAll: () => void;
}) {
  const { t: tx } = useI18n();
  const state = useLatest(`/cards?${query("kind=kanji&limit=1", level, q)}`, version, loadKanji);
  const k = state?.value ?? null;
  const meaning = k?.meaning_id || k?.meanings_en.slice(0, 3).join(", ");
  return (
    <Panel
      icon="漢"
      title={tx("cards.kanji")}
      desc={tx("cards.kanji_terbaru_di_koleksimu_dengan")}
      onAll={onAll}
      testid="vk-kanji-panel"
    >
      {state === null ? (
        <Skeleton className="h-28" />
      ) : state.error ? (
        <p className="text-muted-foreground text-sm">{tx("cards.gagal_memuat_kanji")}</p>
      ) : !k ? (
        <EmptyHint level={level} q={q} kind="kanji" href="/library/kanji" cta={tx("cards.buka_kanji_library")} />
      ) : (
        <div className="grid grid-cols-[auto_1fr] items-center gap-4 sm:grid-cols-[auto_1fr_auto]">
          <div className="flex flex-col items-center gap-2 px-2">
            <span lang="ja" className="font-serif-jp text-6xl leading-none sm:text-7xl" data-testid="vk-kanji-char">
              {k.character}
            </span>
            {k.strokes ? (
              <span className="rounded-lg bg-[#fce9e4] px-3 py-1 text-sm font-semibold dark:bg-white/10" lang="ja">
                {k.strokes}画
              </span>
            ) : null}
          </div>
          <dl className="grid min-w-0 grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dd className="col-span-2 mb-1">
              <LevelTag level={k.jlpt ?? null} estimated />
            </dd>
            <dt lang="ja" className="text-muted-foreground">音読み</dt>
            <dd lang="ja">{k.onyomi.join("、") || "-"}</dd>
            <dt lang="ja" className="text-muted-foreground">訓読み</dt>
            <dd lang="ja">{k.kunyomi.map(kun).join("、") || "-"}</dd>
            <dt className="text-muted-foreground">{tx("cards.arti")}</dt>
            <dd className="min-w-0">{meaning || "-"}</dd>
          </dl>
          <Link
            href={`/cards/kanji/${encodeURIComponent(k.character)}`}
            className="col-span-2 flex items-center justify-center gap-3 rounded-xl border bg-white/85 p-3 text-sm hover:border-[#bd252d]/50 sm:col-span-1 sm:flex-col sm:gap-1 sm:px-5 dark:bg-white/5"
            title={tx("cards.buka_detail_kanji")}
          >
            <span aria-hidden lang="ja" className="font-serif-jp text-4xl text-[#30202a]/25 sm:text-6xl dark:text-white/25">
              {k.character}
            </span>
            <span className="font-medium text-[#a3172a] dark:text-[#ffb3b9]">{tx("cards.detail_kanji")}</span>
          </Link>
        </div>
      )}
    </Panel>
  );
}

/** まつ.る -> まつ(る): okurigana dalam kurung seperti penulisan kamus. */
function kun(r: string) {
  const i = r.indexOf(".");
  return i < 0 ? r : `${r.slice(0, i)}(${r.slice(i + 1)})`;
}

function EmptyHint({ level, q, kind, href, cta }: { level: number | null; q: string; kind: "vocabulary" | "kanji"; href: string; cta: string }) {
  const { t: tx } = useI18n();
  const kindWord = tx(`cards.kindWord.${kind}`);
  return (
    <div className="text-muted-foreground flex h-full flex-col items-start justify-center gap-2 text-sm">
      <p>
        {q || level
          ? tx("cards.emptyMatch", {
              kind: kindWord,
              lvl: level ? tx("cards.emptyMatchLevel", { level }) : "",
              q: q ? tx("cards.emptyMatchQ", { q }) : "",
            })
          : tx("cards.emptyAll", { kind: kindWord })}
      </p>
      <Link href={href} className="font-semibold text-[#a3172a] underline-offset-4 hover:underline dark:text-[#ffb3b9]">
        {cta}
      </Link>
    </div>
  );
}

/* ---------- Pintasan ---------- */

export function VkShortcuts({
  onFlashcard,
  onSpaced,
  onCollection,
  dueNow,
  toReview,
}: {
  onFlashcard: () => void;
  onSpaced: () => void;
  onCollection: () => void;
  dueNow: number;
  toReview: number;
}) {
  const { t: tx } = useI18n();
  const tile =
    "flex items-center gap-3 rounded-2xl border bg-white/85 p-3.5 text-left lg:gap-2.5 lg:p-3 xl:gap-3 xl:p-4 transition-colors hover:border-[#bd252d]/45 focus-visible:ring-2 focus-visible:ring-[#bd252d]/40 focus-visible:outline-none sm:p-4 dark:bg-white/5";
  const icon = "size-7 shrink-0 text-[#bd252d] dark:text-[#ff8f99]";
  const body = (title: string, desc: string) => (
    <span className="min-w-0">
      <span className="block leading-tight font-semibold">{title}</span>
      <span className="text-muted-foreground block truncate text-xs sm:text-sm">{desc}</span>
    </span>
  );
  return (
    <nav aria-label={tx("cards.pintasan_belajar")} className="bg-card grid grid-cols-1 gap-3 rounded-3xl border p-3 sm:grid-cols-2 sm:p-4 lg:grid-cols-5">
      <button type="button" className={tile} onClick={onFlashcard} data-testid="vk-flashcard">
        <Layers className={icon} strokeWidth={1.7} />
        {body(tx("cards.flashcard"), toReview ? tx("cards.toreview_kartu_siap", { toReview }) : tx("cards.hafalan_kartu"))}
      </button>
      <Link href="/practice" className={tile}>
        <ListChecks className={icon} strokeWidth={1.7} />
        {body(tx("cards.latihan"), tx("cards.latihan_soal"))}
      </Link>
      <button type="button" className={tile} onClick={onSpaced} data-testid="vk-spaced">
        <Repeat className={icon} strokeWidth={1.7} />
        {body(tx("cards.spaced_repetition"), dueNow ? tx("cards.duenow_jatuh_tempo", { dueNow }) : tx("cards.ulangi_sesuai_jadwal"))}
      </button>
      <Link href="/cards/study" className={tile} data-testid="vk-study-link">
        <BarChart3 className={icon} strokeWidth={1.7} />
        {body(tx("cards.statistik_hafalan2"), tx("cards.pantau_progres"))}
      </Link>
      <button type="button" className={tile} onClick={onCollection}>
        <Bookmark className={icon} strokeWidth={1.7} />
        {body(tx("cards.koleksi_saya"), tx("cards.kata_kanji_tersimpan"))}
      </button>
    </nav>
  );
}

/* ---------- Ornamen ---------- */

/** Seigaiha di kiri bawah dan momiji di kanan bawah, murni hiasan (fixed, di belakang konten). */
export function VkOrnaments() {
  const leaves = [
    { r: 10, b: 30, s: 74, rot: -20, c: "#c93627" },
    { r: 70, b: 4, s: 52, rot: 25, c: "#df542f" },
    { r: -14, b: 110, s: 58, rot: 60, c: "#e77936" },
    { r: 120, b: 48, s: 30, rot: -50, c: "#b92c2b" },
  ];
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden opacity-90 dark:opacity-30">
      <div className="vk-seigaiha absolute bottom-0 left-0 h-56 w-[min(520px,70vw)] lg:left-[var(--sb-width)]" />
      {leaves.map((l, i) => (
        <svg
          key={i}
          viewBox="0 0 100 100"
          className="absolute"
          style={{ right: l.r, bottom: l.b, width: l.s, height: l.s, transform: `rotate(${l.rot}deg)`, color: l.c }}
        >
          <path d={LEAF_PATH} fill="currentColor" />
        </svg>
      ))}
    </div>
  );
}
