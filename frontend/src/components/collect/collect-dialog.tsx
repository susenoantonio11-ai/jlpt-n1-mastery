"use client";

import Link from "next/link";
import { localizeAttribution } from "@/lib/i18n/server-text";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, BookOpenText, Languages, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError } from "@/lib/api";
import {
  COLLECT_SAVED_EVENT,
  enrichSchema,
  POS_OPTIONS,
  previewSchema,
  saveOutSchema,
  SOURCE_LABEL,
  STATUS_LABEL,
  type CollectKind,
  type Enrich,
  type Identify,
  type Preview,
  type WordMeaning,
} from "@/lib/collect-schemas";
import { tNow, useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";
import { cn } from "@/lib/utils";
import type { Captured } from "./collect-provider";

type Origin = "dictionary" | "ai" | "user" | "analyzer";
type Form = {
  term: string;
  reading: string;
  meaning_id: string;
  meaning_en: string;
  pos: string;
  jlpt: string;
  romaji: string;
  onyomi: string;
  kunyomi: string;
  usage_id: string;
  context_meaning_id: string;
  translation: string;
  examples: string;
  collocations: string;
  synonyms: string;
  antonyms: string;
  note: string;
  tags: string;
  status: string;
  difficulty: string;
};
type Field = keyof Form;

const EMPTY: Form = {
  term: "", reading: "", meaning_id: "", meaning_en: "", pos: "", jlpt: "", romaji: "", onyomi: "", kunyomi: "",
  usage_id: "", context_meaning_id: "", translation: "", examples: "", collocations: "", synonyms: "", antonyms: "",
  note: "", tags: "", status: "new", difficulty: "",
};

const pairs = (xs: WordMeaning[]) => xs.map((x) => `${x.word} | ${x.meaning_id}`).join("\n");
const parsePairs = (s: string, a: string, b: string) =>
  s
    .split("\n")
    .map((l) => l.split("|").map((p) => p.trim()))
    .filter((p) => p[0])
    .map((p) => ({ [a]: p[0], [b]: p.slice(1).join(" | ") }));
const list = (s: string) =>
  s
    .split(/[、,，\n]/)
    .map((x) => x.trim())
    .filter(Boolean);

export function CollectDialog({
  captured,
  kind: initialKind,
  mode,
  identify,
  onClose,
}: {
  captured: Captured;
  kind: CollectKind;
  mode: "save" | "explain";
  identify: Identify | null;
  onClose: () => void;
}) {
  const { t: tx } = useI18n();
  const kanjiChars = useMemo(
    () => identify?.kanji.map((k) => k.character) ?? Array.from(new Set(captured.text.match(/[㐀-鿿豈-﫿々]/g) ?? [])),
    [identify, captured.text],
  );
  const [kind, setKind] = useState<CollectKind>(initialKind === "kanji" && !kanjiChars.length ? "vocabulary" : initialKind);
  const [kanji, setKanji] = useState(kanjiChars[0] ?? "");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [enrich, setEnrich] = useState<Enrich | null>(null);
  const [aiState, setAiState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [aiError, setAiError] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [origin, setOrigin] = useState<Partial<Record<Field, Origin>>>({});
  const [bookmarked, setBookmarked] = useState(false);
  const [verified, setVerified] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dupOpen, setDupOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const touched = useRef<Set<Field>>(new Set());

  // 1. data kamus + cek duplikat (tanpa AI)
  useEffect(() => {
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPreview(null);
    setEnrich(null);
    setAiState("idle");
    setDupOpen(false);
    touched.current = new Set();
    const body =
      kind === "kanji"
        ? { kind, text: captured.text, term: kanji, context: captured.sentence, question_id: captured.source.questionId }
        : {
            kind,
            text: captured.text,
            term: identify?.lemma || undefined,
            reading: identify?.reading || undefined,
            context: captured.sentence,
            question_id: captured.source.questionId,
          };
    api("/collect/preview", previewSchema, { method: "POST", body })
      .then((p) => {
        if (!alive) return;
        setPreview(p);
        const d = p.dictionary;
        const f: Form = {
          ...EMPTY,
          term: p.term,
          reading: p.reading,
          meaning_en: d.meanings_en.slice(0, 3).join("; "),
          pos: d.pos[0] ?? (kind === "vocabulary" ? (identify?.pos ?? "") : ""),
          jlpt: d.jlpt ? String(d.jlpt) : "",
          romaji: p.romaji ?? "",
          onyomi: d.onyomi.join("、"),
          kunyomi: d.kunyomi.join("、"),
        };
        const o: Partial<Record<Field, Origin>> = {};
        if (d.found) {
          for (const k of ["meaning_en", "pos", "jlpt", "onyomi", "kunyomi"] as Field[]) if (f[k]) o[k] = "dictionary";
          if (kind === "vocabulary") o.reading = "dictionary";
        } else if (p.reading) {
          o.reading = "analyzer";
        }
        if (p.romaji) o.romaji = "analyzer";
        setForm(f);
        setOrigin(o);
        if (p.duplicate) setDupOpen(true);
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : tNow("col.gagal_memuat")));
    return () => {
      alive = false;
    };
  }, [kind, kanji, captured, identify]);

  // 2. pengayaan AI otomatis setelah preview siap
  useEffect(() => {
    if (!preview) return;
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAiState("loading");
    setAiError(null);
    api("/collect/enrich", enrichSchema, {
      method: "POST",
      body: { kind: preview.kind, term: preview.term, reading: preview.reading, context: preview.sentence },
    })
      .then((e) => {
        if (!alive) return;
        setEnrich(e);
        setAiState("done");
        const fill: Partial<Form> = {
          meaning_id: e.meaning_id,
          usage_id: e.usage_id,
          context_meaning_id: e.context_meaning_id,
          translation: e.sentence_translation_id,
          examples: e.examples.map((x) => `${x.ja} | ${x.id}`).join("\n"),
          collocations: pairs(e.collocations),
          synonyms: pairs(e.synonyms),
          antonyms: pairs(e.antonyms),
        };
        if (e.reading_guess) fill.reading = e.reading_guess;
        if (e.pos_guess) fill.pos = e.pos_guess;
        setForm((f) => {
          const next = { ...f };
          for (const [k, v] of Object.entries(fill) as [Field, string][]) {
            if (!touched.current.has(k) && v && !(k === "reading" && f.reading)) next[k] = v;
          }
          return next;
        });
        setOrigin((o) => {
          const next = { ...o };
          for (const [k, v] of Object.entries(fill) as [Field, string][]) {
            if (!touched.current.has(k) && v && !next[k]) next[k] = "ai";
          }
          return next;
        });
      })
      .catch((err) => {
        if (!alive) return;
        setAiState("error");
        setAiError(err instanceof Error ? err.message : tNow("col.ai_gagal"));
      });
    return () => {
      alive = false;
    };
  }, [preview]);

  function set(k: Field, v: string) {
    touched.current.add(k);
    setForm((f) => ({ ...f, [k]: v }));
    setOrigin((o) => ({ ...o, [k]: "user" }));
  }

  async function save(action: "create" | "update" | "add_example" | "add_context") {
    if (!preview) return;
    if (action !== "add_context" && action !== "add_example" && !form.meaning_id.trim()) {
      setError(tx("col.isi_arti_indonesia_dulu_atau"));
      return;
    }
    setSaving(true);
    setError(null);
    const fo: Record<string, Origin> = {};
    for (const [k, v] of Object.entries(origin)) if (v) fo[k] = v;
    const body = {
      kind: preview.kind,
      action,
      term: form.term.trim() || preview.term,
      reading: preview.kind === "kanji" ? "" : form.reading.trim(),
      meaning_id: form.meaning_id.trim() || preview.duplicate?.card.meaning_id || "-",
      meaning_en: form.meaning_en.trim(),
      pos: form.pos,
      jlpt: form.jlpt ? Number(form.jlpt) : null,
      romaji: form.romaji.trim(),
      onyomi: list(form.onyomi),
      kunyomi: list(form.kunyomi),
      usage_id: form.usage_id.trim(),
      context_meaning_id: form.context_meaning_id.trim(),
      examples: parsePairs(form.examples, "ja", "id").slice(0, 10),
      collocations: parsePairs(form.collocations, "word", "meaning_id").slice(0, 10),
      synonyms: parsePairs(form.synonyms, "word", "meaning_id").slice(0, 10),
      antonyms: parsePairs(form.antonyms, "word", "meaning_id").slice(0, 10),
      field_origin: fo,
      note: form.note.trim() || null,
      tags: list(form.tags),
      status: form.status,
      bookmarked,
      difficulty: form.difficulty ? Number(form.difficulty) : null,
      verified,
      context: {
        selected_text: captured.text.slice(0, 64),
        sentence: preview.sentence,
        sentence_reading: preview.sentence_reading,
        translation_id: form.translation.trim() || null,
        translation_from_ai: origin.translation === "ai",
        source_module: captured.source.module,
        source_label: captured.source.label,
        question_id: captured.source.questionId,
        document_id: captured.source.documentId,
      },
    };
    try {
      const out = await api("/collect", saveOutSchema, { method: "POST", body });
      window.dispatchEvent(new CustomEvent(COLLECT_SAVED_EVENT, { detail: out }));
      const what = preview.kind === "kanji" ? tx("col.kanji_library") : tx("col.master_kotoba");
      const term = out.card.term;
      const msg = {
        create: tNow("col.savedTo", { term, what }),
        update: tNow("col.updated", { term }),
        add_example: tNow("col.exampleAdded", { term }),
        add_context: out.context_added ? tNow("col.contextAdded", { term }) : tNow("col.contextExists"),
      }[action];
      toast.success(msg, { action: { label: tNow("col.open"), onClick: () => (window.location.href = out.library_url) } });
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setDupOpen(true);
      } else {
        setError(e instanceof Error ? e.message : tx("col.gagal_menyimpan"));
      }
    } finally {
      setSaving(false);
    }
  }

  const dup = preview?.duplicate ?? null;
  const d = preview?.dictionary;
  const src = SOURCE_LABEL[captured.source.module] ?? captured.source.module;
  const libUrl = preview ? (preview.kind === "kanji" ? `/library/kanji/${encodeURIComponent(preview.term)}` : `/library/vocabulary?tab=my&q=${encodeURIComponent(preview.term)}`) : "#";

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl" data-testid="collect-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {mode === "explain" ? <Sparkles className="size-4" /> : kind === "kanji" ? <BookOpenText className="size-4" /> : <Languages className="size-4" />}
            {mode === "explain" ? tx("col.jelaskan_dengan_ai") : kind === "kanji" ? tx("col.simpan_ke_kanji_library") : tx("col.simpan_ke_master_kotoba")}
          </DialogTitle>
          <DialogDescription>
            {tx("collect.selectedFrom", { src })}
            {captured.source.label ? ` (${captured.source.label})` : ""}. {tx("col.checkBefore")}
          </DialogDescription>
        </DialogHeader>

        {/* pilihan tujuan */}
        <div className="flex flex-wrap items-center gap-2">
          <span lang="ja" className="bg-muted rounded px-2 py-1 text-lg font-medium" data-testid="collect-selected">
            {captured.text}
          </span>
          <div className="ml-auto flex rounded-md border p-0.5" role="radiogroup" aria-label={tx("col.tujuan_library")}>
            {(["vocabulary", "kanji"] as const).map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                disabled={k === "kanji" && !kanjiChars.length}
                data-testid={`collect-kind-${k}`}
                onClick={() => setKind(k)}
                className={cn(
                  "rounded px-3 py-1 text-xs font-medium disabled:opacity-40",
                  kind === k ? "bg-primary text-primary-foreground" : "hover:bg-accent",
                )}
              >
                {k === "kanji" ? tx("col.kanji") : tx("col.kosakata")}
                {identify?.recommended === k && tx("col.disarankan")}
              </button>
            ))}
          </div>
        </div>
        {identify && (
          <p className="text-muted-foreground text-xs" data-testid="collect-reason">
            {identify.reason_id}
          </p>
        )}
        {kind === "kanji" && kanjiChars.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5" aria-label={tx("col.pilih_kanji2")}>
            <span className="text-muted-foreground text-xs">{tx("col.pilih_kanji")}</span>
            {kanjiChars.map((c) => (
              <button
                key={c}
                type="button"
                lang="ja"
                data-testid={`collect-kanji-chip-${c}`}
                onClick={() => setKanji(c)}
                className={cn("rounded border px-2 py-0.5 text-lg", c === kanji ? "border-primary bg-primary/10" : "hover:bg-accent")}
              >
                {c}
              </button>
            ))}
          </div>
        )}

        {captured.sentence && (
          <div className="bg-muted/40 rounded-md border p-3 text-sm">
            <p className="text-muted-foreground mb-1 text-xs">{tx("col.kalimat_asli")}</p>
            <p lang="ja" className="leading-relaxed" data-testid="collect-sentence">
              {captured.sentence}
            </p>
            {preview?.sentence_reading && (
              <p lang="ja" className="text-muted-foreground mt-1 text-xs">
                {preview.sentence_reading} <span className="italic">{tx("col.bacaan_dari_analisis_morfologi")}</span>
              </p>
            )}
          </div>
        )}

        {error && <p className="text-destructive text-sm">{error}</p>}

        {dup && dupOpen && (
          <div className="rounded-md border border-amber-400 bg-amber-50 p-3 text-sm dark:bg-amber-950/30" data-testid="collect-duplicate">
            <p className="flex items-center gap-2 font-medium">
              <AlertTriangle className="size-4 text-amber-600" /> {tx("col.item_ini_sudah_ada_di")}
            </p>
            <p className="text-muted-foreground mt-1">
              <span lang="ja">
                {dup.card.term}
                {dup.card.reading ? `（${dup.card.reading}）` : ""}
              </span>{" "}
              {dup.card.meaning_id} · {STATUS_LABEL[dup.card.status]} · {tx("col.nContexts", { n: dup.card.context_count })}
              {dup.same_context && ` · ${tx("col.sentenceSaved")}`}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" variant="outline" asChild>
                <Link href={libUrl} onClick={onClose}>
                  {tx("col.buka_entri")}
                </Link>
              </Button>
              <Button size="sm" variant="outline" disabled={saving} onClick={() => setDupOpen(false)} data-testid="dup-update">
                {tx("col.perbarui_entri")}
              </Button>
              <Button size="sm" variant="outline" disabled={saving || !preview?.sentence || dup.same_context} onClick={() => void save("add_example")} data-testid="dup-add-example">
                {tx("col.tambah_contoh_kalimat")}
              </Button>
              <Button size="sm" disabled={saving || dup.same_context} onClick={() => void save("add_context")} data-testid="dup-add-context">
                {tx("col.tambah_konteks_sumber")}
              </Button>
              <Button size="sm" variant="ghost" onClick={onClose}>
                {tx("col.batal")}
              </Button>
            </div>
          </div>
        )}

        {!preview ? (
          !error && <Skeleton className="h-48 w-full" />
        ) : (
          !(dup && dupOpen) && (
            <div className="space-y-4">
              {/* data kamus */}
              <section className="rounded-md border p-3" data-testid="collect-dictionary">
                <div className="mb-2 flex items-center gap-2">
                  <p className="text-sm font-medium">{tx("col.data_kamus")}</p>
                  <Badge variant="secondary">{d?.found ? `${d.source}` : tx("col.notIn", { src: d?.source ?? "" })}</Badge>
                </div>
                {d?.found ? (
                  preview.kind === "kanji" ? (
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                      <Info label={tx("col.goresan")} value={d.strokes ? String(d.strokes) : null} />
                      <Info label={tx("col.jlpt_perkiraan")} value={d.jlpt ? `N${d.jlpt}` : null} />
                      <Info label={tx("col.radikal")} value={d.radical ? `${d.radical.character ?? ""} ${d.radical.name_en ?? ""} (#${d.radical.number})` : null} />
                      <Info label={tx("col.frekuensi")} value={d.frequency ? `#${d.frequency}` : null} />
                      {d.common_words.length > 0 && (
                        <div className="col-span-2 sm:col-span-4">
                          <dt className="text-muted-foreground text-xs">{tx("col.kata_umum")}</dt>
                          <dd lang="ja" className="text-sm">
                            {d.common_words
                              .slice(0, 6)
                              .map((w) => `${w.word}（${w.reading}）`)
                              .join("、")}
                          </dd>
                        </div>
                      )}
                    </dl>
                  ) : (
                    <p className="text-sm">
                      {d.readings.join("、")} · {d.pos_label ?? "-"} · {d.jlpt ? tx("col.jlptEst", { n: d.jlpt }) : tx("col.jlptNone")}
                    </p>
                  )
                ) : (
                  <p className="text-muted-foreground text-sm">{tx("col.kamus_terbuka_tidak_punya_entri")}</p>
                )}
                {d && d.other_readings.length > 0 && (
                  <p className="text-muted-foreground mt-1 text-xs">
                    {tx("col.tulisan_sama_kata_lain_tidak")}{" "}
                    {d.other_readings.map((o) => `${o.readings[0]} = ${o.meanings_en[0]}`).join(" · ")}
                  </p>
                )}
              </section>

              {/* AI */}
              <section className="space-y-3" data-testid="collect-ai">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium">{tx("col.isi_entri")}</p>
                  {aiState === "loading" && <Badge variant="outline">{tx("col.ai_sedang_menganalisis")}</Badge>}
                  {aiState === "done" && (
                    <Badge variant="outline" className="border-amber-400 text-amber-700" data-testid="collect-ai-label">
                      {tx("col.field_bertanda_ai_dibuat_ai")}
                    </Badge>
                  )}
                  {aiState === "error" && <Badge variant="outline">{tx("col.ai_tidak_tersedia")} {aiError}</Badge>}
                </div>
                {mode === "explain" && enrich?.context_meaning_id && (
                  <div className="bg-primary/5 rounded-md border p-3 text-sm" data-testid="collect-explanation">
                    <p className="font-medium">{tx("col.arti_di_kalimat_ini")}</p>
                    <p>{enrich.context_meaning_id}</p>
                    {enrich.usage_id && <p className="text-muted-foreground mt-1">{enrich.usage_id}</p>}
                  </div>
                )}
                {enrich && enrich.uncertain.length > 0 && (
                  <p className="text-xs text-amber-700">{tx("col.ai_tidak_yakin")} {enrich.uncertain.join("; ")}</p>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <F label={preview.kind === "kanji" ? tx("col.kanji") : tx("col.kosakata_bentuk_kamus")} o={origin.term}>
                    <Input lang="ja" value={form.term} onChange={(e) => set("term", e.target.value)} readOnly={preview.kind === "kanji"} />
                  </F>
                  {preview.kind === "vocabulary" ? (
                    <F label={tx("col.bacaan_hiragana")} o={origin.reading}>
                      <Input lang="ja" value={form.reading} onChange={(e) => set("reading", e.target.value)} data-testid="collect-reading" />
                    </F>
                  ) : (
                    <F label={tx("col.onyomi")} o={origin.onyomi}>
                      <Input lang="ja" value={form.onyomi} onChange={(e) => set("onyomi", e.target.value)} />
                    </F>
                  )}
                  {preview.kind === "kanji" && (
                    <F label={tx("col.kunyomi")} o={origin.kunyomi}>
                      <Input lang="ja" value={form.kunyomi} onChange={(e) => set("kunyomi", e.target.value)} />
                    </F>
                  )}
                  <F label={tx("col.arti_indonesia")} o={origin.meaning_id}>
                    <Input value={form.meaning_id} onChange={(e) => set("meaning_id", e.target.value)} data-testid="collect-meaning-id" />
                  </F>
                  <F label={tx("col.meaning_english")} o={origin.meaning_en}>
                    <Input value={form.meaning_en} onChange={(e) => set("meaning_en", e.target.value)} data-testid="collect-meaning-en" />
                  </F>
                  {preview.kind === "vocabulary" && (
                    <>
                      <F label={tx("col.kelas_kata")} o={origin.pos}>
                        <NativeSelect value={form.pos} onChange={(e) => set("pos", e.target.value)} className="w-full">
                          <option value="">-</option>
                          {POS_OPTIONS.map((p) => (
                            <option key={p.value} value={p.value}>
                              {p.label}
                            </option>
                          ))}
                        </NativeSelect>
                      </F>
                      <F label={tx("col.romaji")} o={origin.romaji}>
                        <Input value={form.romaji} onChange={(e) => set("romaji", e.target.value)} />
                      </F>
                    </>
                  )}
                  <F label={tx("col.level_jlpt_perkiraan")} o={origin.jlpt}>
                    <NativeSelect value={form.jlpt} onChange={(e) => set("jlpt", e.target.value)} className="w-full" data-testid="collect-jlpt">
                      <option value="">{tx("col.tidak_diketahui")}</option>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n} value={n}>
                          N{n}
                        </option>
                      ))}
                    </NativeSelect>
                  </F>
                </div>
                {captured.sentence && (
                  <>
                    <F label={tx("col.terjemahan_kalimat_asli")} o={origin.translation}>
                      <Textarea rows={2} value={form.translation} onChange={(e) => set("translation", e.target.value)} />
                    </F>
                    <F label={tx("col.arti_di_kalimat_ini")} o={origin.context_meaning_id}>
                      <Textarea rows={2} value={form.context_meaning_id} onChange={(e) => set("context_meaning_id", e.target.value)} />
                    </F>
                  </>
                )}
                <F label={tx("col.penjelasan_pemakaian")} o={origin.usage_id}>
                  <Textarea rows={2} value={form.usage_id} onChange={(e) => set("usage_id", e.target.value)} />
                </F>
                <F label={tx("col.contoh_kalimat_satu_per_baris")} o={origin.examples}>
                  <Textarea lang="ja" rows={3} value={form.examples} onChange={(e) => set("examples", e.target.value)} />
                </F>
                {preview.kind === "vocabulary" && (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <F label={tx("col.kolokasi_kata_arti")} o={origin.collocations}>
                      <Textarea lang="ja" rows={3} value={form.collocations} onChange={(e) => set("collocations", e.target.value)} />
                    </F>
                    <F label={tx("col.sinonim")} o={origin.synonyms}>
                      <Textarea lang="ja" rows={3} value={form.synonyms} onChange={(e) => set("synonyms", e.target.value)} />
                    </F>
                    <F label={tx("col.antonim")} o={origin.antonyms}>
                      <Textarea lang="ja" rows={3} value={form.antonyms} onChange={(e) => set("antonyms", e.target.value)} />
                    </F>
                  </div>
                )}
              </section>

              {/* milik user */}
              <section className="grid gap-3 sm:grid-cols-3">
                <F label={tx("col.status_belajar")}>
                  <NativeSelect value={form.status} onChange={(e) => set("status", e.target.value)} className="w-full" data-testid="collect-status">
                    {Object.entries(STATUS_LABEL).map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </NativeSelect>
                </F>
                <F label={tx("col.tingkat_kesulitan")}>
                  <NativeSelect value={form.difficulty} onChange={(e) => set("difficulty", e.target.value)} className="w-full">
                    <option value="">-</option>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </NativeSelect>
                </F>
                <F label={tx("col.tag_pisah_koma")}>
                  <Input value={form.tags} onChange={(e) => set("tags", e.target.value)} placeholder="dokkai, N1" />
                </F>
                <div className="sm:col-span-3">
                  <F label={tx("col.catatan_pribadi")}>
                    <Textarea rows={2} value={form.note} onChange={(e) => set("note", e.target.value)} />
                  </F>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <Switch checked={bookmarked} onCheckedChange={setBookmarked} /> {tx("col.bookmark")}
                </label>
                <label className="flex items-center gap-2 text-sm sm:col-span-2">
                  <Switch checked={verified} onCheckedChange={setVerified} data-testid="collect-verified" /> {tx("col.saya_sudah_mengecek_semua_isinya")}
                </label>
              </section>
            </div>
          )
        )}

        <DialogFooter>
          {dup && !dupOpen && (
            <p className="text-muted-foreground mr-auto self-center text-xs">{tx("col.menyimpan_akan_memperbarui_entri_yang")}</p>
          )}
          <Button variant="outline" onClick={onClose}>
            {tx("col.batal")}
          </Button>
          {!(dup && dupOpen) && (
            <Button disabled={!preview || saving} onClick={() => void save(dup ? "update" : "create")} data-testid="collect-save">
              {saving ? tx("col.saving") : dup ? tx("col.perbarui_entri") : preview?.kind === "kanji" ? tx("col.simpan_ke_kanji_library") : tx("col.simpan_ke_master_kotoba")}
            </Button>
          )}
        </DialogFooter>
        {d?.attribution && <p className="text-muted-foreground text-[11px]">{localizeAttribution(d.attribution)}</p>}
      </DialogContent>
    </Dialog>
  );
}

const ORIGIN_CLS: Record<Origin, string> = {
  dictionary: "border-emerald-500 text-emerald-700",
  ai: "border-amber-400 text-amber-700",
  user: "border-sky-400 text-sky-700",
  analyzer: "border-slate-400 text-slate-600",
};
const ORIGIN_TAG = Object.fromEntries(
  (Object.keys(ORIGIN_CLS) as Origin[]).map((o) => [o, { cls: ORIGIN_CLS[o], get label() { return tNow(`col.origin.${o}` as I18nKey); } }]),
) as Record<Origin, { label: string; cls: string }>;

function F({ label, o, children }: { label: string; o?: Origin; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <Label className="flex items-center gap-1.5 text-xs">
        {label}
        {o && (
          <Badge variant="outline" className={cn("h-4 px-1 text-[10px]", ORIGIN_TAG[o].cls)}>
            {ORIGIN_TAG[o].label}
          </Badge>
        )}
      </Label>
      {children}
    </div>
  );
}

function Info({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return (
    <div>
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd lang="ja">{value}</dd>
    </div>
  );
}
