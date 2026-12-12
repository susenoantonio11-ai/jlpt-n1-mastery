"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Loader2, Plus, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError } from "@/lib/api";
import {
  assistSchema,
  emitGrammarChanged,
  EMPTY_DRAFT,
  grammarDetailSchema,
  LEVELS,
  type GrammarDetail,
  type GrammarDraft,
} from "@/lib/grammar-schemas";
import { OriginBadge } from "./grammar-detail";

type TextKey = Exclude<keyof GrammarDraft, "similar" | "examples">;
const FIELDS: { key: TextKey; label: string; long?: boolean; ja?: boolean }[] = [
  { key: "reading", label: "Hiragana", ja: true },
  { key: "romaji", label: "Romaji" },
  { key: "category", label: "Kategori" },
  { key: "meaning_id", label: "Arti (Indonesia)" },
  { key: "meaning_en", label: "Meaning (English)" },
  { key: "explanation_id", label: "Penjelasan (Indonesia)", long: true },
  { key: "explanation_en", label: "Explanation (English)", long: true },
  { key: "formation", label: "Rumus / pola bentuk", ja: true },
  { key: "connections", label: "Jenis kata yang disambung" },
  { key: "usage_notes", label: "Kondisi pemakaian", long: true },
  { key: "nuance", label: "Nuansa", long: true },
  { key: "formality", label: "Formalitas" },
  { key: "common_mistakes", label: "Kesalahan umum", long: true },
  { key: "exam_tips", label: "Tips ujian", long: true },
];

/** Editor isi pola (dipakai di tambah manual, edit, dan review import). origins: asal kolom untuk label. */
export function DraftEditor({
  draft,
  onChange,
  origins = {},
}: {
  draft: GrammarDraft;
  onChange: (d: GrammarDraft) => void;
  origins?: Record<string, string>;
}) {
  const set = <K extends keyof GrammarDraft>(k: K, v: GrammarDraft[K]) => onChange({ ...draft, [k]: v });
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor="g-pattern">Pola grammar *</Label>
        <Input id="g-pattern" lang="ja" value={draft.pattern} onChange={(e) => set("pattern", e.target.value)} placeholder="～にほかならない" data-testid="field-pattern" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {FIELDS.map((f) => (
          <div key={f.key} className={f.long ? "space-y-1 sm:col-span-2" : "space-y-1"}>
            <Label htmlFor={`g-${f.key}`} className="flex items-center gap-2">
              {f.label} <OriginBadge origin={origins[f.key]} />
            </Label>
            {f.long ? (
              <Textarea id={`g-${f.key}`} rows={2} value={draft[f.key]} onChange={(e) => set(f.key, e.target.value)} data-testid={`field-${f.key}`} />
            ) : (
              <Input id={`g-${f.key}`} lang={f.ja ? "ja" : undefined} value={draft[f.key]} onChange={(e) => set(f.key, e.target.value)} data-testid={`field-${f.key}`} />
            )}
          </div>
        ))}
      </div>
      <div className="space-y-2">
        <Label className="flex items-center gap-2">
          Contoh kalimat (minimal 3 disarankan) <OriginBadge origin={origins.examples} />
        </Label>
        {draft.examples.map((ex, i) => (
          <div key={i} className="space-y-1 rounded-md border p-2" data-testid="example-editor">
            <div className="flex gap-2">
              <Input
                lang="ja"
                value={ex.ja}
                placeholder="Kalimat Jepang (hiragana dibuat otomatis)"
                onChange={(e) => set("examples", draft.examples.map((x, j) => (j === i ? { ...x, ja: e.target.value, origin: "user" } : x)))}
              />
              <Button size="icon" variant="ghost" aria-label="Hapus contoh" onClick={() => set("examples", draft.examples.filter((_, j) => j !== i))}>
                <Trash2 />
              </Button>
            </div>
            <Input
              value={ex.id}
              placeholder="Terjemahan Indonesia"
              onChange={(e) => set("examples", draft.examples.map((x, j) => (j === i ? { ...x, id: e.target.value, translation_origin: "user" } : x)))}
            />
            <Input
              value={ex.en}
              placeholder="English translation"
              onChange={(e) => set("examples", draft.examples.map((x, j) => (j === i ? { ...x, en: e.target.value, translation_origin: "user" } : x)))}
            />
            <OriginBadge origin={ex.origin} />
          </div>
        ))}
        <Button size="sm" variant="outline" onClick={() => set("examples", [...draft.examples, { ja: "", id: "", en: "", origin: "user", translation_origin: "user" }])}>
          <Plus /> Tambah contoh
        </Button>
      </div>
      <div className="space-y-2">
        <Label>Pola mirip dan perbedaannya</Label>
        {draft.similar.map((s, i) => (
          <div key={i} className="flex gap-2">
            <Input lang="ja" className="w-40" value={s.pattern} onChange={(e) => set("similar", draft.similar.map((x, j) => (j === i ? { ...x, pattern: e.target.value } : x)))} />
            <Input value={s.difference_id} placeholder="Perbedaannya" onChange={(e) => set("similar", draft.similar.map((x, j) => (j === i ? { ...x, difference_id: e.target.value } : x)))} />
            <Button size="icon" variant="ghost" aria-label="Hapus" onClick={() => set("similar", draft.similar.filter((_, j) => j !== i))}>
              <Trash2 />
            </Button>
          </div>
        ))}
        <Button size="sm" variant="outline" onClick={() => set("similar", [...draft.similar, { pattern: "", difference_id: "" }])}>
          <Plus /> Tambah pola mirip
        </Button>
      </div>
    </div>
  );
}

function cleanDraft(d: GrammarDraft): GrammarDraft {
  return {
    ...d,
    examples: d.examples.filter((x) => x.ja.trim()),
    similar: d.similar.filter((x) => x.pattern.trim()),
  };
}

/** Dialog tambah manual (dengan AI Assist) atau edit pola milik sendiri. */
export function GrammarFormDialog({
  open,
  onOpenChange,
  editing,
  defaultLevel,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  editing?: GrammarDetail | null;
  defaultLevel?: number;
  onSaved: (g: GrammarDetail) => void;
}) {
  const fromDetail = (g: GrammarDetail): GrammarDraft => ({
    pattern: g.pattern,
    reading: g.reading,
    romaji: g.romaji ?? "",
    category: g.category ?? "",
    meaning_id: g.meaning_id,
    meaning_en: g.meaning_en ?? "",
    explanation_id: g.explanation_id ?? "",
    explanation_en: g.explanation_en ?? "",
    formation: g.formation,
    connections: g.connections ?? "",
    usage_notes: g.usage_notes ?? "",
    nuance: g.nuance ?? "",
    formality: g.formality ?? "",
    common_mistakes: g.common_mistakes ?? "",
    exam_tips: g.exam_tips ?? "",
    similar: g.similar,
    examples: g.examples
      .filter((x) => !x.personal)
      .map((x) => ({ ja: x.ja, id: x.id, en: x.en, origin: (x.origin as "source" | "ai_generated" | "user") ?? "user", translation_origin: (x.translation_origin as "source" | "ai_generated" | "user" | null) ?? null })),
  });
  const [draft, setDraft] = useState<GrammarDraft>(editing ? fromDetail(editing) : EMPTY_DRAFT);
  const [level, setLevel] = useState<number>(editing?.jlpt_level ?? defaultLevel ?? 1);
  const [assisted, setAssisted] = useState<{ draft: GrammarDraft; fields: string[]; level: number | null; conf: number | null } | null>(null);
  const [busy, setBusy] = useState<"assist" | "save" | null>(null);
  const [consentNeeded, setConsentNeeded] = useState(false);

  // Kolom dari AI yang belum diubah user tetap berlabel AI saat disimpan
  const aiFields = assisted ? assisted.fields.filter((f) => JSON.stringify(draft[f as keyof GrammarDraft]) === JSON.stringify(assisted.draft[f as keyof GrammarDraft])) : [];
  const origins = Object.fromEntries(aiFields.map((f) => [f, "ai_generated"]));

  async function runAssist(consent = false) {
    if (!draft.pattern.trim()) {
      toast.error("Tulis polanya dulu, misalnya ～にほかならない");
      return;
    }
    setBusy("assist");
    try {
      if (consent) await api("/ai/consent", null, { method: "POST", body: { consent: true } });
      const r = await api("/grammar/assist", assistSchema, {
        method: "POST",
        body: { pattern: draft.pattern, reading: draft.reading, hint: draft.meaning_id },
      });
      // Isi yang sudah diketik user tidak ditimpa
      const merged: GrammarDraft = { ...r.draft };
      for (const k of Object.keys(draft) as (keyof GrammarDraft)[]) {
        const v = draft[k];
        if (Array.isArray(v) ? v.length : v) (merged as Record<string, unknown>)[k] = v;
      }
      merged.examples = draft.examples.length ? [...draft.examples, ...r.draft.examples] : r.draft.examples;
      setDraft(merged);
      setAssisted({ draft: merged, fields: r.ai_fields.filter((f) => !(draft[f as keyof GrammarDraft] as string | unknown[])?.length).concat(draft.examples.length ? [] : ["examples"]), level: r.predicted_level, conf: r.level_confidence });
      if (r.predicted_level && !editing) setLevel(r.predicted_level);
      setConsentNeeded(false);
      if (r.duplicate_of) toast.warning("Pola ini sudah ada di library. Menyimpan akan ditolak sebagai duplikat.");
      else toast.success("Draft diisi AI. Periksa dulu sebelum disimpan.");
    } catch (e) {
      if (e instanceof ApiError && e.code === "ai_consent_required") setConsentNeeded(true);
      else toast.error(e instanceof Error ? e.message : "AI Assist gagal");
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (!draft.pattern.trim()) {
      toast.error("Pola wajib diisi");
      return;
    }
    setBusy("save");
    try {
      const body = { ...cleanDraft(draft), jlpt_level: level, ai_fields: aiFields };
      const g = editing
        ? await api(`/grammar/${editing.id}`, grammarDetailSchema, { method: "PATCH", body })
        : await api("/grammar", grammarDetailSchema, { method: "POST", body });
      toast.success(editing ? "Perubahan disimpan" : `${g.pattern} ditambahkan ke N${g.jlpt_level}`);
      emitGrammarChanged();
      onSaved(g);
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menyimpan");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{editing ? `Edit ${editing.pattern}` : "Tambah Grammar"}</DialogTitle>
          <DialogDescription>
            Tulis polanya, lalu isi sendiri atau tekan AI Assist untuk membuat draft. Isi dari AI diberi label &quot;Dibuat AI, perlu dicek&quot;.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="g-level">Level JLPT</Label>
            <NativeSelect id="g-level" value={level} onChange={(e) => setLevel(Number(e.target.value))} className="w-28" data-testid="field-level">
              {LEVELS.map((n) => (
                <option key={n} value={n}>
                  N{n}
                </option>
              ))}
            </NativeSelect>
          </div>
          <Button variant="secondary" onClick={() => void runAssist()} disabled={busy !== null} data-testid="grammar-assist">
            {busy === "assist" ? <Loader2 className="animate-spin" /> : <Sparkles />} AI Assist
          </Button>
          {assisted?.level && (
            <span className="text-muted-foreground text-xs">
              Perkiraan AI: N{assisted.level}
              {assisted.conf != null && ` (keyakinan ${Math.round(assisted.conf * 100)}%)`}. JLPT tidak punya daftar grammar resmi.
            </span>
          )}
        </div>
        {consentNeeded && (
          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:bg-amber-950/30">
            AI Assist mengirim pola dan isi draft ke layanan AI.{" "}
            <Button size="sm" variant="outline" onClick={() => void runAssist(true)}>
              Setuju dan lanjutkan
            </Button>
          </div>
        )}
        <DraftEditor draft={draft} onChange={setDraft} origins={origins} />
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button onClick={() => void save()} disabled={busy !== null} data-testid="grammar-save">
            {busy === "save" && <Loader2 className="animate-spin" />} Simpan
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
