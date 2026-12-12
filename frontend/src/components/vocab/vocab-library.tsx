"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { BookOpen, Bookmark, CheckCircle2, LayoutGrid, LineChart, Layers, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { LEVELS, overviewSchema, setLabel, setSchema, VOCAB_CHANGED_EVENT, wordListSchema, type VocabDetail, type VocabOverview, type VocabWord } from "@/lib/vocab-schemas";
import { CollectZone } from "@/components/collect/collect-provider";
import { COLLECT_SAVED_EVENT } from "@/lib/collect-schemas";
import { Ring, Term } from "./vocab-bits";
import { VocabDetailDialog, type DetailTarget } from "./vocab-detail";
import { VocabFormDialog } from "./vocab-form";
import { JlptVocabulary } from "./vocab-jlpt";
import { MyVocabulary } from "./vocab-mine";
import { LearningProgress } from "./vocab-progress";
import { VocabularyStudy } from "./vocab-study";

type Tab = "jlpt" | "my" | "study" | "progress";
const TABS: { key: Tab; label: string; icon: typeof LayoutGrid }[] = [
  { key: "jlpt", label: "JLPT Vocabulary", icon: LayoutGrid },
  { key: "my", label: "My Vocabulary", icon: Bookmark },
  { key: "study", label: "Vocabulary Study", icon: Layers },
  { key: "progress", label: "Learning Progress", icon: LineChart },
];

function GlobalSearch({ onOpen }: { onOpen: (w: VocabWord) => void }) {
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
    <div className="relative w-full sm:w-80">
      <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
      <Input
        className="rounded-xl pl-9"
        placeholder="Cari kosakata..."
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        aria-label="Cari kosakata di database JLPT"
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

export function VocabLibrary() {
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
      .catch((e) => toast.error(e instanceof Error ? e.message : "Gagal memuat ringkasan"));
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
    <CollectZone source={{ module: "library", label: "Master Kotoba" }} className="manabi-glass manabi-momiji">
      {/* Latar musim gugur + daun momiji. Ganti tema cukup ubah prop theme ("sakura" | "momiji"). */}
      <SceneBackdrop theme="momiji" />
      <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="bg-card flex items-center gap-4 rounded-2xl border px-4 py-3 shadow-xs">
          <span className="grid size-14 shrink-0 place-items-center rounded-2xl bg-white/90 shadow-sm dark:bg-white/10">
            <BookOpen className="size-8 text-blue-600" />
          </span>
          <div className="flex flex-col gap-1 md:flex-row md:items-center md:gap-5">
            <div>
              <h1 className="text-2xl leading-tight font-bold tracking-tight sm:text-3xl">Master Kotoba</h1>
              <p lang="ja" className="font-serif-jp text-lg leading-tight font-bold text-[#C62835] dark:text-[#F08A98]">
                マスター語彙
              </p>
            </div>
            <p className="text-muted-foreground max-w-md text-sm md:border-l md:border-[#25334A]/30 md:pl-5 dark:md:border-white/20">
              Kuasai kosakata JLPT N5 – N1 lengkap dengan arti, contoh kalimat, dan latihan.
            </p>
          </div>
        </div>
        <GlobalSearch onOpen={(w) => setDetail({ vocabulary_id: w.vocabulary_id })} />
      </div>

      <div className="bg-card mb-5 grid grid-cols-2 gap-1 rounded-2xl border p-1 shadow-xs md:grid-cols-4" role="tablist" aria-label="Bagian Master Kotoba">
        {TABS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            data-testid={`tab-${key}`}
            onClick={() => setParam({ tab: key === "jlpt" ? null : key, q: null, word: null })}
            className={cn(
              "flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors sm:text-base",
              tab === key ? "bg-blue-600 text-white shadow" : "hover:bg-background",
            )}
          >
            <Icon className="size-5" /> {label}
          </button>
        ))}
      </div>

      <div className="mb-5 grid gap-3 md:grid-cols-3" data-testid="stats">
        <div className="bg-card flex items-center gap-4 rounded-2xl border p-4 shadow-xs">
          <span className="grid size-16 place-items-center rounded-full bg-blue-50 dark:bg-blue-950">
            <BookOpen className="size-7 text-blue-600" />
          </span>
          <div>
            <p className="text-muted-foreground text-sm">Total Kosakata</p>
            <p className="text-3xl font-bold" data-testid="stat-total">
              {overview ? overview.database_total.toLocaleString("id-ID") : "–"}
            </p>
            <p className="text-muted-foreground text-xs">{overview ? `${overview.collection_total.toLocaleString("id-ID")} di koleksi kamu` : ""}</p>
          </div>
        </div>
        <div className="flex items-center gap-4 rounded-2xl border bg-emerald-50/60 p-4 shadow-xs dark:bg-emerald-950/30">
          <span className="grid size-16 place-items-center rounded-full bg-emerald-100 dark:bg-emerald-900">
            <CheckCircle2 className="size-8 text-emerald-600" />
          </span>
          <div>
            <p className="text-muted-foreground text-sm">Sudah Dikuasai</p>
            <p className="text-3xl font-bold" data-testid="stat-mastered">
              {overview ? overview.mastered.toLocaleString("id-ID") : "–"}
            </p>
            <p className="text-muted-foreground text-xs">{overview ? `${overview.learning + overview.familiar} dipelajari · ${overview.new} baru` : ""}</p>
          </div>
        </div>
        <div className="bg-card flex items-center gap-4 rounded-2xl border p-4 shadow-xs">
          <Ring pct={overview?.progress_pct ?? 0} />
          <div>
            <p className="text-muted-foreground text-sm">Progress Belajar</p>
            <p className="text-2xl font-bold">
              {overview ? `${overview.mastered.toLocaleString("id-ID")} / ${overview.database_total.toLocaleString("id-ID")}` : "–"}
            </p>
            <p className="text-muted-foreground text-xs">{overview ? `${overview.due_now} kartu jatuh tempo` : ""}</p>
          </div>
        </div>
      </div>

      {(tab === "jlpt" || tab === "study") && (
        <div className="mb-5 grid grid-cols-3 gap-2 sm:grid-cols-5 lg:w-3/4" role="tablist" aria-label="Level JLPT" data-testid="level-tabs">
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
                  "bg-card rounded-xl border py-2.5 text-lg font-semibold shadow-xs transition-colors",
                  level === n ? "border-blue-600 bg-blue-600 text-white" : "hover:border-muted-foreground/30",
                )}
                title={s ? `${s.database_total} kata, ${s.sets} set, ${s.mastered} dikuasai` : undefined}
              >
                N{n}
                {s && <span className={cn("block text-[11px] font-normal", level === n ? "text-blue-100" : "text-muted-foreground")}>{s.database_total} kata</span>}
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

      <p className="text-muted-foreground mt-6 text-[11px] leading-snug" data-testid="attribution">
        {overview?.attribution}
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
