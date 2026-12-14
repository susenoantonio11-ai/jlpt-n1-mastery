"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Eye, EyeOff, RotateCcw, Shuffle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { localizedList, tNowRaw } from "@/lib/i18n/runtime";
import { detailSchema, emitVocabChanged, gradeSchema, LEVELS, studySchema, type VocabWord } from "@/lib/vocab-schemas";
import { AiTag, BookmarkButton, LevelBadge, SpeakButton, StatusBadge, Term } from "./vocab-bits";
import { tNow, useI18n } from "@/lib/i18n/auth-i18n";

type Mode = "daily" | "set" | "random" | "incorrect" | "due";
const MODES: { value: Mode; label: string; hint: string }[] = (["daily", "set", "random", "incorrect", "due"] as const).map((value) => ({
  value,
  get label() {
    return tNowRaw(`kt.mode.${value}`);
  },
  get hint() {
    return tNowRaw(`kt.modeHint.${value}`);
  },
}));
const GRADES = localizedList("enum.grade", "g", [
  { g: "again", cls: "border-red-300 text-red-700 hover:bg-red-50" },
  { g: "hard", cls: "border-amber-300 text-amber-700 hover:bg-amber-50" },
  { g: "good", cls: "border-sky-300 text-sky-700 hover:bg-sky-50" },
  { g: "easy", cls: "border-emerald-300 text-emerald-700 hover:bg-emerald-50" },
] as const);

export function VocabularyStudy({ setId, setName, level }: { setId: string | null; setName: string | null; level: number }) {
  const { t: tx } = useI18n();
  const [mode, setMode] = useState<Mode>(setId ? "set" : "daily");
  const [lvl, setLvl] = useState(String(level));
  const [items, setItems] = useState<VocabWord[] | null>(null);
  const [i, setI] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [showMeaning, setShowMeaning] = useState(true);
  const [showExample, setShowExample] = useState(true);
  const [stats, setStats] = useState({ done: 0, again: 0, mastered: 0 });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset/muat ulang saat input berubah
    if (setId) setMode("set");
  }, [setId]);

  const load = useCallback(() => {
    setItems(null);
    setI(0);
    setFlipped(false);
    setStats({ done: 0, again: 0, mastered: 0 });
    const p = new URLSearchParams({ mode, limit: mode === "set" ? "100" : "20" });
    if (mode === "set" && setId) p.set("set_id", setId);
    if ((mode === "random" || mode === "daily") && lvl) p.set("level", lvl);
    if (mode === "set" && !setId) {
      setItems([]);
      return;
    }
    api(`/vocab/study?${p}`, studySchema)
      .then((r) => setItems(r.items))
      .catch((e) => toast.error(e instanceof Error ? e.message : tNow("kt.gagal_memuat_sesi")));
  }, [mode, setId, lvl]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- reset/muat ulang saat input berubah
  useEffect(load, [load]);

  const cur = items?.[i] ?? null;

  async function grade(g: string) {
    if (!cur) return;
    setBusy(true);
    try {
      const r = await api("/vocab/study/grade", gradeSchema, {
        method: "POST",
        body: cur.card_id ? { card_id: cur.card_id, grade: g } : { vocabulary_id: cur.vocabulary_id, grade: g },
      });
      if (r.auto_mastered) toast.success(tx("kt.term_dikuasai_interval_review_21", { term: cur.term }));
      setStats((s) => ({ done: s.done + 1, again: s.again + (g === "again" ? 1 : 0), mastered: s.mastered + (r.auto_mastered ? 1 : 0) }));
      setItems((xs) => xs?.map((x, k) => (k === i ? r.word : x)) ?? xs);
      setI((k) => k + 1);
      setFlipped(false);
      emitVocabChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("kt.gagal_menyimpan"));
    } finally {
      setBusy(false);
    }
  }

  async function mark(patch: { status?: string; bookmarked?: boolean }) {
    if (!cur) return;
    try {
      const d = cur.card_id
        ? await api(`/vocab/my/${cur.card_id}`, detailSchema, { method: "PATCH", body: patch })
        : await api(`/vocab/words/${cur.vocabulary_id}/state`, detailSchema, { method: "PUT", body: patch });
      setItems((xs) => xs?.map((x, k) => (k === i ? { ...x, ...d } : x)) ?? xs);
      emitVocabChanged();
      if (patch.status) toast.success(patch.status === "mastered" ? tx("kt.ditandai_mastered") : tx("kt.ditandai_learning"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("kt.gagal_menyimpan"));
    }
  }

  return (
    <div className="space-y-4" data-testid="study">
      <div className="bg-card flex flex-wrap items-end gap-3 rounded-2xl border p-4 shadow-xs">
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground block text-xs">{tx("kt.mode")}</span>
          <NativeSelect value={mode} onChange={(e) => setMode(e.target.value as Mode)} data-testid="study-mode" aria-label={tx("kt.mode_belajar")}>
            {MODES.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </NativeSelect>
        </label>
        {(mode === "random" || mode === "daily") && (
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground block text-xs">{tx("kt.level")}</span>
            <NativeSelect value={lvl} onChange={(e) => setLvl(e.target.value)} aria-label={tx("kt.level_latihan")}>
              <option value="">{tx("kt.semua")}</option>
              {LEVELS.map((n) => (
                <option key={n} value={n}>
                  N{n}
                </option>
              ))}
            </NativeSelect>
          </label>
        )}
        <p className="text-muted-foreground max-w-sm text-xs">
          {MODES.find((m) => m.value === mode)?.hint}
          {mode === "set" && setName ? `: ${setName}` : ""}
        </p>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setShowMeaning((v) => !v)} aria-pressed={showMeaning} data-testid="toggle-meaning">
            {showMeaning ? <EyeOff className="size-4" /> : <Eye className="size-4" />} {showMeaning ? tx("kt.sembunyikan_arti") : tx("kt.tampilkan_arti")}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setShowExample((v) => !v)} aria-pressed={showExample} data-testid="toggle-example">
            {showExample ? <EyeOff className="size-4" /> : <Eye className="size-4" />} {showExample ? tx("kt.sembunyikan_contoh") : tx("kt.tampilkan_contoh")}
          </Button>
          <Button variant="outline" size="sm" onClick={load}>
            <Shuffle className="size-4" /> {tx("kt.sesi_baru")}
          </Button>
        </div>
      </div>

      {!items ? (
        <Skeleton className="h-80" />
      ) : items.length === 0 ? (
        <p className="bg-card text-muted-foreground rounded-2xl border p-10 text-center text-sm">
          {mode === "set" ? tx("kt.pilih_set_di_tab_jlpt") : mode === "incorrect" ? tx("kt.belum_ada_kata_yang_salah") : tx("kt.tidak_ada_kartu_untuk_mode")}
        </p>
      ) : !cur ? (
        <div className="bg-card space-y-3 rounded-2xl border p-10 text-center" data-testid="study-done">
          <p className="text-2xl font-semibold">{tx("kt.sesi_selesai")}</p>
          <p className="text-muted-foreground text-sm">
            {tx("kt.sessionStats", { done: stats.done, again: stats.again, mastered: stats.mastered })}
          </p>
          <Button onClick={load}>
            <RotateCcw className="size-4" /> {tx("kt.ulangi_sesi")}
          </Button>
        </div>
      ) : (
        <div className="mx-auto max-w-2xl">
          <div className="text-muted-foreground mb-2 flex items-center justify-between text-sm">
            <span data-testid="study-count">
              {tx("kt.kartu")} {i + 1} / {items.length}
            </span>
            <span className="flex items-center gap-2">
              <LevelBadge level={cur.jlpt_level} />
              <StatusBadge status={cur.status} />
            </span>
          </div>
          <div className="bg-muted mb-3 h-1.5 overflow-hidden rounded-full">
            <div className="h-full bg-blue-600 transition-all" style={{ width: `${(i / items.length) * 100}%` }} />
          </div>
          <button
            type="button"
            onClick={() => setFlipped((f) => !f)}
            className="bg-card flex min-h-72 w-full flex-col items-center justify-center gap-3 rounded-2xl border p-8 text-center shadow-sm"
            data-testid="flashcard"
            aria-label={tx("kt.balik_kartu")}
          >
            <Term term={cur.term} reading={flipped ? cur.reading : ""} size="xl" />
            {!flipped && <span className="text-muted-foreground text-sm">{tx("kt.klik_kartu_untuk_melihat_bacaan")}</span>}
            {flipped && (
              <div className="w-full space-y-3 text-left" data-testid="flashcard-back">
                {cur.romaji && <p className="text-muted-foreground text-center italic">{cur.romaji}</p>}
                {showMeaning && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="rounded-lg border p-3">
                      <p className="text-muted-foreground text-xs font-semibold">{tx("kt.arti_id")}</p>
                      <p>
                        {cur.meaning_id ?? <span className="text-muted-foreground text-sm">{tx("kt.belum_ada")}</span>}
                        <AiTag origin={cur.meaning_id_origin} />
                      </p>
                    </div>
                    <div className="rounded-lg border p-3">
                      <p className="text-muted-foreground text-xs font-semibold">{tx("kt.meaning_en")}</p>
                      <p className="text-sm">{cur.meanings_en.slice(0, 2).join(" / ") || "-"}</p>
                    </div>
                  </div>
                )}
                {showExample && cur.example && (
                  <div className="bg-muted/40 rounded-lg border p-3" data-testid="flashcard-example">
                    <p lang="ja" className="text-lg">
                      {cur.example.ja}
                    </p>
                    {cur.example.reading && (
                      <p lang="ja" className="text-sm text-sky-700 dark:text-sky-300">
                        {cur.example.reading}
                      </p>
                    )}
                    {cur.example.id && (
                      <p className="text-sm">
                        {cur.example.id}
                        <AiTag origin={cur.example.id_origin} />
                      </p>
                    )}
                    {cur.example.en && <p className="text-muted-foreground text-sm">{cur.example.en}</p>}
                  </div>
                )}
              </div>
            )}
          </button>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            <SpeakButton text={cur.reading || cur.term} />
            <BookmarkButton on={cur.bookmarked} onToggle={() => mark({ bookmarked: !cur.bookmarked })} />
            <Button size="sm" variant="outline" onClick={() => mark({ status: "learning" })} data-testid="study-mark-learning">
              {tx("kt.mark_as_learning")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => mark({ status: "mastered" })} data-testid="study-mark-mastered">
              {tx("kt.mark_as_mastered")}
            </Button>
          </div>
          <div className={cn("mt-4 grid grid-cols-4 gap-2", !flipped && "opacity-60")}>
            {GRADES.map((b) => (
              <Button key={b.g} variant="outline" className={b.cls} disabled={busy || !flipped} onClick={() => grade(b.g)} data-testid={`grade-${b.g}`}>
                {b.label}
              </Button>
            ))}
          </div>
          {!flipped && <p className="text-muted-foreground mt-2 text-center text-xs">{tx("kt.balik_kartu_dulu_sebelum_menilai")}</p>}
        </div>
      )}
    </div>
  );
}
