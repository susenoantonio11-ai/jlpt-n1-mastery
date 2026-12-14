"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { localizeAttribution } from "@/lib/i18n/server-text";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { BookOpen, Bookmark, CheckCircle2, LayoutGrid, LineChart, Layers, Search, Star, TrendingUp } from "lucide-react";
import { Input } from "@/components/ui/input";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Skeleton } from "@/components/ui/skeleton";
import { BrushLine, VkOrnaments } from "@/components/cards/vk-dashboard";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { LEVELS, overviewSchema, setLabel, setSchema, VOCAB_CHANGED_EVENT, wordListSchema, type VocabDetail, type VocabOverview, type VocabWord } from "@/lib/vocab-schemas";
import { CollectZone } from "@/components/collect/collect-provider";
import { COLLECT_SAVED_EVENT } from "@/lib/collect-schemas";
import { Term } from "./vocab-bits";
import { VocabDetailDialog, type DetailTarget } from "./vocab-detail";
import { VocabFormDialog } from "./vocab-form";
import { JlptVocabulary } from "./vocab-jlpt";
import { MyVocabulary } from "./vocab-mine";
import { LearningProgress } from "./vocab-progress";
import { VocabularyStudy } from "./vocab-study";
import { INTL_LOCALE, tNow, useI18n } from "@/lib/i18n/auth-i18n";
import { localizedList } from "@/lib/i18n/runtime";

type Tab = "jlpt" | "my" | "study" | "progress";
const TABS: { key: Tab; label: string; icon: typeof LayoutGrid }[] = localizedList("kt.tab", "key", [
  { key: "jlpt" as Tab, icon: LayoutGrid },
  { key: "my" as Tab, icon: Bookmark },
  { key: "study" as Tab, icon: Layers },
  { key: "progress" as Tab, icon: LineChart },
]);

function GlobalSearch({ onOpen }: { onOpen: (w: VocabWord) => void }) {
  const { t: tx } = useI18n();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<VocabWord[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!q.trim()) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reset/muat ulang saat input berubah
      setHits([]);
      return;
    }
    const t = setTimeout(() => {
      api(`/vocab/words?q=${encodeURIComponent(q.trim())}&limit=8`, wordListSchema)
        .then((r) => setHits(r.items))
        .catch(() => setHits([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="relative w-full sm:w-80 lg:mt-[clamp(1rem,4vw,3.5rem)]">
      <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
      <Input
        className="h-11 rounded-full border-white/80 bg-white/90 pl-9 shadow-sm"
        placeholder={tx("kt.cari_kosakata")}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        aria-label={tx("kt.cari_kosakata_di_database_jlpt")}
        data-testid="global-search"
      />
      {open && hits.length > 0 && (
        <ul className="bg-popover absolute z-30 mt-1 max-h-80 w-full overflow-y-auto rounded-xl border p-1 shadow-lg" data-testid="global-hits">
          {hits.map((w) => (
            <li key={w.vocabulary_id}>
              <button type="button" className="hover:bg-muted flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left" onMouseDown={() => onOpen(w)}>
                <Term term={w.term} reading={w.reading} />
                <span className="text-muted-foreground truncate text-xs">
                  N{w.jlpt_level} · {w.meaning_id ?? w.meanings_en[0]}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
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

export function VocabLibrary() {
  const { t: tx } = useI18n();
  const { t: tr, locale } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const legacyWord = params.get("word");
  const tab = (params.get("tab") as Tab | null) ?? (legacyWord ? "my" : "jlpt");
  const level = Number(params.get("level") ?? 1);
  const setId = params.get("set");
  const [overview, setOverview] = useState<VocabOverview | null>(null);
  const [detail, setDetail] = useState<DetailTarget>(null);
  const [form, setForm] = useState<{ open: boolean; editing: VocabDetail | null; level?: number }>({ open: false, editing: null });
  const [setName, setSetName] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const setParam = useCallback(
    (patch: Record<string, string | null>) => {
      const p = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === "") p.delete(k);
        else p.set(k, v);
      }
      router.replace(`${pathname}?${p}`, { scroll: false });
    },
    [params, pathname, router],
  );

  useEffect(() => {
    const on = () => setTick((t) => t + 1);
    window.addEventListener(VOCAB_CHANGED_EVENT, on);
    window.addEventListener(COLLECT_SAVED_EVENT, on);
    return () => {
      window.removeEventListener(VOCAB_CHANGED_EVENT, on);
      window.removeEventListener(COLLECT_SAVED_EVENT, on);
    };
  }, []);

  useEffect(() => {
    api("/vocab/overview", overviewSchema)
      .then(setOverview)
      .catch((e) => toast.error(e instanceof Error ? e.message : tNow("kt.gagal_memuat_ringkasan")));
  }, [tick]);

  useEffect(() => {
    if (!setId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reset/muat ulang saat input berubah
      setSetName(null);
      return;
    }
    api(`/vocab/sets/${setId}`, setSchema)
      .then((s) => setSetName(`${setLabel(s)} (N${s.level})`))
      .catch(() => setSetName(null));
  }, [setId]);

  // Di My Vocabulary buka versi koleksi (kartu), di tempat lain buka entri database JLPT
  const open = (w: VocabWord) =>
    setDetail(w.card_id && (tab === "my" || !w.vocabulary_id) ? { card_id: w.card_id } : { vocabulary_id: w.vocabulary_id });

  return (
    <CollectZone source={{ module: "library", label: tx("kt.master_kotoba") }} className="manabi-glass manabi-omatsuri manabi-kotoba relative">
      {/* Taman Nara musim semi. 40% atas pemandangan dibiarkan terbuka, konten mulai di bagian blur. */}
      <SceneBackdrop theme="nara-spring" />
      <VkOrnaments />
      {/* Hero gaya Grammar Library: tanpa kotak supaya pemandangan tidak tertutup */}
      <header className="mt-4 mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 lg:mt-[clamp(1rem,4vw,3.5rem)] lg:max-w-[780px]">
          <div className="flex items-center gap-4">
            <span aria-hidden className="vk-red grid size-16 shrink-0 place-items-center rounded-2xl text-white sm:size-[76px]">
              <BookOpen className="size-8 sm:size-9" />
            </span>
            <div className="min-w-0 [text-shadow:0_1px_3px_rgb(0_0_0/0.6),0_2px_14px_rgb(40_14_20/0.65)]">
              <h1 className="font-serif text-[26px] leading-tight font-semibold whitespace-nowrap text-white sm:text-[42px]">{tr("hero.kotoba.title")}</h1>
              <p lang={locale === "ja" ? "en" : "ja"} data-testid="kotoba-title-ja" className="flex items-center gap-3 text-[#ffe4e8]">
                <span className="font-serif-jp text-lg tracking-[0.12em] whitespace-nowrap sm:text-xl">{tr("hero.kotoba.sub")}</span>
                <BrushLine className="h-3 w-16 shrink-0 sm:w-32" />
              </p>
            </div>
          </div>
          <p className="mt-3 max-w-2xl text-sm font-medium text-white/95 [text-shadow:0_1px_3px_rgb(0_0_0/0.6),0_2px_12px_rgb(40_14_20/0.55)]">
            {tr("hero.kotoba.desc")}
          </p>
        </div>
        <GlobalSearch onOpen={(w) => setDetail({ vocabulary_id: w.vocabulary_id })} />
      </header>

      <div className="mb-5 grid grid-cols-2 gap-1 rounded-full border border-white/80 bg-[#fff9f4]/80 p-1 shadow-sm backdrop-blur max-md:rounded-3xl md:grid-cols-4 dark:border-white/10 dark:bg-[#24181c]/80" role="tablist" aria-label={tx("kt.bagian_master_kotoba")}>
        {TABS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            data-testid={`tab-${key}`}
            onClick={() => setParam({ tab: key === "jlpt" ? null : key, q: null, word: null })}
            className={cn(
              "flex items-center justify-center gap-1.5 rounded-full px-2 py-2.5 text-[13px] font-medium whitespace-nowrap transition-colors sm:gap-2 sm:px-3 sm:text-base",
              tab === key ? "vk-red text-white shadow" : "text-[#4a3a40] hover:bg-white/70 dark:text-[#f6ecee] dark:hover:bg-white/10",
            )}
          >
            <Icon className="size-4 shrink-0 sm:size-5" /> {label}
          </button>
        ))}
      </div>

      {(tab === "jlpt" || tab === "study") && (
        <div className="mb-5 grid grid-cols-3 gap-2 sm:grid-cols-5 lg:w-3/4" role="tablist" aria-label={tx("kt.level_jlpt")} data-testid="level-tabs">
          {LEVELS.map((n) => {
            const s = overview?.levels.find((l) => l.level === n);
            return (
              <button
                key={n}
                type="button"
                role="tab"
                aria-selected={level === n}
                data-testid={`level-n${n}`}
                onClick={() => setParam({ level: String(n), set: null })}
                className={cn(
                  "rounded-2xl border-2 py-2.5 text-lg font-semibold shadow-xs transition-colors",
                  level === n ? "vk-red border-transparent text-white" : "bg-card border-transparent hover:border-[#f1d6cb]",
                )}
                title={s ? tx("kt.database_total_kata_sets_set", { database_total: s.database_total, sets: s.sets, mastered: s.mastered }) : undefined}
              >
                N{n}
                {s && <span className={cn("block text-[11px] font-normal", level === n ? "text-white/85" : "text-muted-foreground")}>{tx("kt.nWords", { n: s.database_total })}</span>}
              </button>
            );
          })}
        </div>
      )}

      {tab === "jlpt" && (
        <JlptVocabulary
          level={level}
          setId={setId}
          onSet={(id) => setParam({ set: id })}
          onOpen={open}
          onStudy={(id) => setParam({ tab: "study", set: id })}
        />
      )}
      {tab === "my" && <MyVocabulary initialQ={params.get("q") ?? ""} startFound={!!legacyWord || params.get("view") === "found"} onOpen={open} onAdd={(lv) => setForm({ open: true, editing: null, level: lv })} />}
      {tab === "study" && <VocabularyStudy setId={setId} setName={setName} level={level} />}
      {tab === "progress" && <LearningProgress />}

      {/* 4 statistik dipindah ke bawah seperti Grammar Library. Semua angka dari /vocab/overview. */}
      <section className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="stats" aria-label={tx("kt.statistik_master_kotoba")}>
        <Stat icon={<BookOpen className="size-6" />} label={tx("kt.total_kosakata")} testid="stat-total" value={overview?.database_total.toLocaleString(INTL_LOCALE[locale])} note={overview ? tx("kt.n_di_koleksi_kamu", { n: overview.collection_total.toLocaleString(INTL_LOCALE[locale]) }) : undefined} />
        <Stat icon={<CheckCircle2 className="size-6" />} label={tx("kt.sudah_dikuasai")} testid="stat-mastered" value={overview?.mastered.toLocaleString(INTL_LOCALE[locale])} note={overview ? tx("kt.learning_dipelajari_n_baru", { learning: overview.learning + overview.familiar, n: overview.new }) : undefined} />
        <Stat icon={<TrendingUp className="size-6" />} label={tx("kt.progress_belajar")} testid="stat-progress" value={overview ? `${Math.round(overview.progress_pct)}%` : undefined} progress={overview?.progress_pct} note={overview ? tx("kt.due_now_kartu_jatuh_tempo", { due_now: overview.due_now }) : undefined} />
        <Stat icon={<Star className="size-6" />} label={tx("kt.favorit")} testid="stat-favorite" value={overview?.bookmarked.toLocaleString(INTL_LOCALE[locale])} note={tx("kt.kosakata_yang_kamu_bookmark")} />
      </section>

      <p className="text-muted-foreground mt-6 text-[11px] leading-snug" data-testid="attribution">
        {localizeAttribution(overview?.attribution)}
      </p>

      <VocabDetailDialog
        target={detail}
        onClose={() => setDetail(null)}
        onEdit={(d) => {
          setDetail(null);
          setForm({ open: true, editing: d });
        }}
      />
      <VocabFormDialog
        open={form.open}
        editing={form.editing}
        defaultLevel={form.level}
        onClose={() => setForm({ open: false, editing: null })}
        onSaved={(d) => {
          setForm({ open: false, editing: null });
          setDetail({ card_id: d.card_id });
        }}
      />
    </CollectZone>
  );
}
