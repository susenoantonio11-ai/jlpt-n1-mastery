"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { BookOpen, ChevronRight, Languages, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api";
import { POS_OPTIONS } from "@/lib/collect-schemas";
import { cn } from "@/lib/utils";
import {
  detailSchema, emitVocabChanged, fmtDate, setLabel, setListSchema, translateSchema, VOCAB_CHANGED_EVENT, wordListSchema,
  type VocabSet, type VocabWord,
} from "@/lib/vocab-schemas";
import { AiTag, BookmarkButton, ProgressBar, SpeakButton, StatusBadge, Term } from "./vocab-bits";

export function SetList({
  sets,
  selected,
  onPick,
  title,
}: {
  sets: VocabSet[] | null;
  selected: string | null;
  onPick: (id: string) => void;
  title: string;
}) {
  return (
    <section className="bg-card rounded-2xl border p-4 shadow-xs" data-testid="set-list">
      <h2 className="mb-3 text-lg font-semibold">{title}</h2>
      {!sets ? (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16" />
          ))}
        </div>
      ) : sets.length === 0 ? (
        <p className="text-muted-foreground text-sm">Belum ada set di level ini.</p>
      ) : (
        <ul className="max-h-[640px] space-y-2 overflow-y-auto pr-1">
          {sets.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => onPick(s.id)}
                data-testid="set-item"
                data-active={selected === s.id}
                className={cn(
                  "hover:bg-muted/60 flex w-full items-center gap-3 rounded-xl border border-transparent p-3 text-left transition-colors",
                  selected === s.id && "border-blue-200 bg-blue-50 dark:border-blue-900 dark:bg-blue-950/40",
                )}
              >
                <span className="bg-background grid size-10 shrink-0 place-items-center rounded-lg border">
                  <BookOpen className="size-5 text-blue-600" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{setLabel(s)}</span>
                  <span className="text-muted-foreground flex items-center gap-2 text-sm">
                    <span className="shrink-0">{s.word_count} kosakata</span>
                    <ProgressBar pct={s.progress_pct} className="w-full max-w-28" />
                    <span className="w-10 shrink-0 text-right text-xs" data-testid="set-pct">
                      {Math.round(s.progress_pct)}%
                    </span>
                  </span>
                  <span className="text-muted-foreground block text-[11px]">
                    {s.mastered} dikuasai · {s.learning} dipelajari · aktivitas: {fmtDate(s.last_activity)}
                  </span>
                </span>
                <ChevronRight className="text-muted-foreground size-4 shrink-0" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function WordTable({
  words,
  onOpen,
  onChanged,
  showLevel,
}: {
  words: VocabWord[] | null;
  onOpen: (w: VocabWord) => void;
  onChanged: () => void;
  showLevel?: boolean;
}) {
  async function toggleBookmark(w: VocabWord) {
    try {
      if (w.card_id) await api(`/vocab/my/${w.card_id}`, detailSchema, { method: "PATCH", body: { bookmarked: !w.bookmarked } });
      else await api(`/vocab/words/${w.vocabulary_id}/state`, detailSchema, { method: "PUT", body: { bookmarked: true } });
      emitVocabChanged();
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menyimpan");
    }
  }
  if (!words)
    return (
      <div className="space-y-2">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-12" />
        ))}
      </div>
    );
  if (!words.length) return <p className="text-muted-foreground py-8 text-center text-sm">Tidak ada kosakata yang cocok.</p>;
  return (
    <div className="max-h-[640px] overflow-auto">
      <table className="w-full text-sm" data-testid="word-table">
        <thead className="bg-card sticky top-0 z-10">
          <tr className="bg-muted/60 text-left">
            <th className="rounded-l-lg px-3 py-2 font-semibold">No.</th>
            <th className="px-3 py-2 font-semibold">Kosakata</th>
            <th className="px-3 py-2 font-semibold">Arti (ID)</th>
            <th className="hidden px-3 py-2 font-semibold md:table-cell">Meaning (EN)</th>
            <th className="hidden px-3 py-2 font-semibold xl:table-cell">Status</th>
            <th className="rounded-r-lg px-3 py-2" aria-label="Aksi" />
          </tr>
        </thead>
        <tbody>
          {words.map((w, i) => (
            <tr key={w.vocabulary_id ?? w.card_id ?? i} className="hover:bg-muted/40 cursor-pointer border-b" onClick={() => onOpen(w)} data-testid="word-row">
              <td className="text-muted-foreground px-3 py-2">{w.position ?? i + 1}</td>
              <td className="px-3 py-2 whitespace-nowrap">
                <Term term={w.term} reading={w.reading} />
                {showLevel && w.jlpt_level && <span className="text-muted-foreground ml-2 text-xs">N{w.jlpt_level}</span>}
              </td>
              <td className="px-3 py-2" data-testid="row-meaning-id">
                <div className="line-clamp-2 max-w-64">
                  {w.meaning_id ? (
                    <>
                      {w.meaning_id}
                      <AiTag origin={w.meaning_id_origin} />
                    </>
                  ) : (
                    <span className="text-muted-foreground text-xs">belum ada</span>
                  )}
                </div>
              </td>
              <td className="hidden max-w-64 truncate px-3 py-2 md:table-cell" title={w.meanings_en.join(" / ")}>
                {w.meanings_en[0] ?? "-"}
              </td>
              <td className="hidden px-3 py-2 whitespace-nowrap xl:table-cell">
                {w.in_collection ? <StatusBadge status={w.status} /> : <span className="text-muted-foreground text-xs">–</span>}
              </td>
              <td className="px-1 py-1 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                <SpeakButton text={w.reading || w.term} />
                <BookmarkButton on={w.bookmarked} onToggle={() => toggleBookmark(w)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function JlptVocabulary({
  level,
  setId,
  onSet,
  onOpen,
  onStudy,
}: {
  level: number;
  setId: string | null;
  onSet: (id: string | null) => void;
  onOpen: (w: VocabWord) => void;
  onStudy: (setId: string) => void;
}) {
  const [sets, setSets] = useState<VocabSet[] | null>(null);
  const [words, setWords] = useState<VocabWord[] | null>(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [category, setCategory] = useState("");
  const [bookmarked, setBookmarked] = useState(false);
  const [tick, setTick] = useState(0);
  const [translating, setTranslating] = useState(false);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    window.addEventListener(VOCAB_CHANGED_EVENT, reload);
    return () => window.removeEventListener(VOCAB_CHANGED_EVENT, reload);
  }, [reload]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset/muat ulang saat input berubah
    setSets(null);
    api(`/vocab/sets?level=${level}`, setListSchema)
      .then((r) => {
        setSets(r.items);
        if (r.items.length && !r.items.some((s) => s.id === setId)) onSet(r.items[0].id);
      })
      .catch((e) => toast.error(e instanceof Error ? e.message : "Gagal memuat set"));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setId hanya dipakai untuk memilih set awal
  }, [level, tick]);

  useEffect(() => {
    if (!setId) return;
    const t = setTimeout(() => {
      const p = new URLSearchParams();
      if (q.trim()) p.set("q", q.trim());
      if (status) p.set("status", status);
      if (category) p.set("category", category);
      if (bookmarked) p.set("bookmarked", "true");
      api(`/vocab/sets/${setId}/words?${p}`, wordListSchema)
        .then((r) => setWords(r.items))
        .catch((e) => toast.error(e instanceof Error ? e.message : "Gagal memuat kosakata"));
    }, 200);
    return () => clearTimeout(t);
  }, [setId, q, status, category, bookmarked, tick]);

  const current = sets?.find((s) => s.id === setId) ?? null;
  const missingId = words?.filter((w) => !w.meaning_id).length ?? 0;

  async function translate() {
    if (!setId) return;
    setTranslating(true);
    try {
      for (let i = 0; i < 6; i++) {
        const r = await api(`/vocab/sets/${setId}/translate`, translateSchema, { method: "POST" });
        reload();
        if (r.remaining === 0) {
          toast.success("Arti Indonesia set ini sudah lengkap. Hasil AI ditandai dan perlu dicek.");
          break;
        }
        if (r.filled === 0) break;
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === "ai_not_configured") toast.error("Fitur AI belum aktif di server.");
      else toast.error(e instanceof Error ? e.message : "Gagal menerjemahkan");
    } finally {
      setTranslating(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(280px,360px)_1fr]">
      <SetList sets={sets} selected={setId} onPick={(id) => onSet(id)} title={`JLPT N${level} – Vocabulary Set`} />
      <section className="bg-card min-w-0 rounded-2xl border p-4 shadow-xs" data-testid="set-panel">
        {current ? (
          <>
            <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold" data-testid="set-title">
                  {setLabel(current)} (JLPT N{level})
                </h2>
                <p className="text-muted-foreground text-sm">
                  {current.word_count} kosakata • Progress: {Math.round(current.progress_pct)}% ({current.mastered}/{current.word_count})
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {missingId > 0 && (
                  <Button variant="outline" onClick={translate} disabled={translating} data-testid="translate-set" title="Memakai kuota AI. Hasil ditandai perlu dicek.">
                    <Languages className="size-4" /> {translating ? "Melengkapi…" : `Lengkapi arti Indonesia (${missingId})`}
                  </Button>
                )}
                <Button className="bg-blue-600 hover:bg-blue-700" onClick={() => onStudy(current.id)} data-testid="start-set">
                  <Play className="size-4" /> Mulai Belajar
                </Button>
              </div>
            </div>
            <div className="mb-3 grid gap-2 sm:grid-cols-4">
              <Input placeholder="Cari di set ini…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cari di set" />
              <NativeSelect value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter status" className="w-full">
                <option value="">Semua status</option>
                <option value="uncollected">Belum dikoleksi</option>
                <option value="new">Baru</option>
                <option value="learning">Sedang dipelajari</option>
                <option value="mastered">Dikuasai</option>
              </NativeSelect>
              <NativeSelect value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter kategori" className="w-full">
                <option value="">Semua kategori</option>
                {POS_OPTIONS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </NativeSelect>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={bookmarked} onChange={(e) => setBookmarked(e.target.checked)} /> Hanya bookmark
              </label>
            </div>
            <WordTable words={words} onOpen={onOpen} onChanged={reload} />
          </>
        ) : (
          <Skeleton className="h-64" />
        )}
      </section>
    </div>
  );
}
