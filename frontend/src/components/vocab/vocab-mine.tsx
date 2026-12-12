"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Download, FolderPlus, Plus, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { ApiError, api } from "@/lib/api";
import { POS_OPTIONS } from "@/lib/collect-schemas";
import { cn } from "@/lib/utils";
import {
  emitVocabChanged, importSchema, LEVELS, setLabel, setListSchema, setSchema, VOCAB_CHANGED_EVENT, wordListSchema,
  type VocabSet, type VocabWord,
} from "@/lib/vocab-schemas";
import { VocabularyLibrary } from "@/components/library/vocabulary-library";
import { WordTable } from "./vocab-jlpt";

const PAGE = 50;

export function MyVocabulary({
  initialQ,
  startFound = false,
  onOpen,
  onAdd,
}: {
  initialQ: string;
  startFound?: boolean;
  onOpen: (w: VocabWord) => void;
  onAdd: (level?: number) => void;
}) {
  const [view, setView] = useState<"collection" | "found">(startFound ? "found" : "collection");
  const [q, setQ] = useState(initialQ);
  const [level, setLevel] = useState("");
  const [setId, setSetId] = useState("");
  const [source, setSource] = useState("");
  const [status, setStatus] = useState("");
  const [category, setCategory] = useState("");
  const [bookmarked, setBookmarked] = useState(false);
  const [sort, setSort] = useState("recent");
  const [page, setPage] = useState(0);
  const [words, setWords] = useState<VocabWord[] | null>(null);
  const [total, setTotal] = useState(0);
  const [sets, setSets] = useState<VocabSet[]>([]);
  const [tick, setTick] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- reset/muat ulang saat input berubah
  useEffect(() => setQ(initialQ), [initialQ]);
  useEffect(() => {
    window.addEventListener(VOCAB_CHANGED_EVENT, reload);
    return () => window.removeEventListener(VOCAB_CHANGED_EVENT, reload);
  }, [reload]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset/muat ulang saat input berubah
    setSetId("");
    if (!level || level === "0") {
      setSets([]);
      return;
    }
    api(`/vocab/sets?level=${level}&personal=true`, setListSchema)
      .then((r) => setSets(r.items))
      .catch(() => setSets([]));
  }, [level, tick]);

  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE), sort });
      if (q.trim()) p.set("q", q.trim());
      if (level) p.set("level", level);
      if (setId) p.set("set_id", setId);
      if (source) p.set("source", source);
      if (status) p.set("status", status);
      if (category) p.set("category", category);
      if (bookmarked) p.set("bookmarked", "true");
      api(`/vocab/my?${p}`, wordListSchema)
        .then((r) => {
          setWords(r.items);
          setTotal(r.total);
        })
        .catch((e) => toast.error(e instanceof Error ? e.message : "Gagal memuat"));
    }, 200);
    return () => clearTimeout(t);
  }, [q, level, setId, source, status, category, bookmarked, sort, page, tick]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- reset/muat ulang saat input berubah
  useEffect(() => setPage(0), [q, level, setId, source, status, category, bookmarked, sort]);

  async function importCsv(file: File) {
    const fd = new FormData();
    fd.append("file", file);
    try {
      const res = await fetch("/api/v1/vocab/my/import", { method: "POST", body: fd, credentials: "same-origin" });
      const body = await res.json();
      if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? "error", body?.error?.message ?? "Gagal impor");
      const r = importSchema.parse(body);
      toast.success(`Impor selesai: ${r.created} ditambahkan, ${r.duplicates} duplikat dilewati${r.errors.length ? `, ${r.errors.length} baris bermasalah` : ""}.`);
      r.errors.slice(0, 3).forEach((m) => toast.message(m));
      emitVocabChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal impor CSV");
    }
  }

  async function newSet() {
    if (!level || level === "0") {
      toast.message("Pilih level dulu, lalu buat set baru.");
      return;
    }
    const title = window.prompt("Nama set (opsional)") ?? "";
    try {
      const s = await api("/vocab/sets", setSchema, { method: "POST", body: { level: Number(level), title: title || null } });
      toast.success(`${setLabel(s)} dibuat`);
      reload();
      setSetId(s.id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal membuat set");
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="bg-muted inline-flex rounded-lg p-1" role="tablist" aria-label="Tampilan koleksi">
          {(
            [
              ["collection", "Koleksi saya"],
              ["found", "Ditemukan di soal & audio"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={view === k}
              onClick={() => setView(k)}
              className={cn("rounded-md px-3 py-1.5 text-sm", view === k && "bg-background font-medium shadow-xs")}
            >
              {label}
            </button>
          ))}
        </div>
        {view === "collection" && (
          <div className="ml-auto flex flex-wrap gap-2">
            <Button onClick={() => onAdd(level && level !== "0" ? Number(level) : undefined)} data-testid="add-word">
              <Plus className="size-4" /> Tambah kosakata
            </Button>
            <Button variant="outline" onClick={() => fileRef.current?.click()} data-testid="import-csv">
              <Upload className="size-4" /> Import CSV
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              data-testid="import-file"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importCsv(f);
                e.target.value = "";
              }}
            />
            <Button variant="outline" asChild>
              <a href="/api/v1/vocab/my/export.csv" download data-testid="export-csv">
                <Download className="size-4" /> Export CSV
              </a>
            </Button>
          </div>
        )}
      </div>

      {view === "found" ? (
        <VocabularyLibrary embedded />
      ) : (
        <>
          <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-7">
            <Input className="sm:col-span-3 lg:col-span-2" placeholder="Cari kanji, hiragana, romaji, arti…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cari koleksi" data-testid="my-search" />
            <NativeSelect value={level} onChange={(e) => setLevel(e.target.value)} aria-label="Filter level" className="w-full">
              <option value="">Semua level</option>
              {LEVELS.map((n) => (
                <option key={n} value={n}>
                  N{n}
                </option>
              ))}
              <option value="0">Tanpa level</option>
            </NativeSelect>
            <NativeSelect value={source} onChange={(e) => setSource(e.target.value)} aria-label="Filter sumber" className="w-full" data-testid="filter-source">
              <option value="">Manual + Otomatis</option>
              <option value="manual">Manual</option>
              <option value="automatic">Otomatis</option>
            </NativeSelect>
            <NativeSelect value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter status" className="w-full">
              <option value="">Semua status</option>
              <option value="new">Baru</option>
              <option value="learning">Sedang dipelajari</option>
              <option value="familiar">Sudah familiar</option>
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
            <NativeSelect value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Urutkan" className="w-full">
              <option value="recent">Terbaru</option>
              <option value="term">Bacaan (あ-ん)</option>
              <option value="level">Level</option>
            </NativeSelect>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={bookmarked} onChange={(e) => setBookmarked(e.target.checked)} /> Hanya bookmark
            </label>
            {level && level !== "0" && (
              <>
                <span className="text-muted-foreground ml-2">Set pribadi N{level}:</span>
                <button type="button" onClick={() => setSetId("")} className={cn("rounded-full border px-2.5 py-0.5", !setId && "border-blue-500 bg-blue-50 dark:bg-blue-950")}>
                  Semua
                </button>
                {sets.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    data-testid="my-set-chip"
                    onClick={() => setSetId(s.id)}
                    className={cn("rounded-full border px-2.5 py-0.5", setId === s.id && "border-blue-500 bg-blue-50 dark:bg-blue-950")}
                  >
                    {setLabel(s)} · {s.word_count}/100 · {Math.round(s.progress_pct)}%
                  </button>
                ))}
                <Button size="sm" variant="ghost" onClick={newSet}>
                  <FolderPlus className="size-4" /> Set baru
                </Button>
              </>
            )}
          </div>
          <section className="bg-card rounded-2xl border p-4 shadow-xs">
            <p className="text-muted-foreground mb-2 text-sm" data-testid="my-total">
              {total} kosakata di koleksi
            </p>
            {words && words.length === 0 && total === 0 && !q ? (
              <p className="text-muted-foreground py-8 text-center text-sm">
                Koleksi masih kosong. Simpan kata dari tab JLPT Vocabulary, sorot kata di Bank Soal lalu pilih Simpan ke Kosakata, atau tambah manual.
              </p>
            ) : (
              <WordTable words={words} onOpen={onOpen} onChanged={reload} showLevel />
            )}
            {total > PAGE && (
              <div className="mt-3 flex items-center justify-end gap-2 text-sm">
                <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                  Sebelumnya
                </Button>
                <span>
                  {page + 1} / {Math.ceil(total / PAGE)}
                </span>
                <Button size="sm" variant="outline" disabled={(page + 1) * PAGE >= total} onClick={() => setPage((p) => p + 1)}>
                  Berikutnya
                </Button>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
