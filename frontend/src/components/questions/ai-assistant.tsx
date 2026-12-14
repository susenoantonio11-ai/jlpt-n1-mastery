"use client";

import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { AlertTriangle, Check, Loader2, Sparkles } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { assistOutSchema, type AssistOut } from "@/lib/ai-schemas";
import type { FormState } from "./question-form";
import { useI18n } from "@/lib/i18n/auth-i18n";
import { useEnumLabels } from "@/lib/i18n/enum-labels";

/** Tombol AI Assistant di Manual Question Builder. Saran AI hanya diterapkan bila user menekan Terapkan. */
export function AIAssistant({ f, set }: { f: FormState; set: (patch: Partial<FormState>) => void }) {
  const { t: tx } = useI18n();
  const L = useEnumLabels();
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<AssistOut | null>(null);
  const [applied, setApplied] = useState<Set<string>>(new Set());

  const ready = f.stem_ja.trim() && f.options.filter((o) => o.trim()).length >= 2 && f.options.every((o) => o.trim());

  async function run() {
    setBusy(true);
    setApplied(new Set());
    try {
      setRes(
        await api("/ai/assist", assistOutSchema, {
          method: "POST",
          body: {
            prompt_ja: f.prompt_ja || null,
            passage_ja: f.passage_ja || null,
            stem_ja: f.stem_ja,
            target_text: f.target_text || null,
            options: f.options,
            correct_position: f.correct_position,
          },
        }),
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("qb2.ai_assistant_gagal"));
    } finally {
      setBusy(false);
    }
  }

  function apply(key: string, patch: Partial<FormState>) {
    set(patch);
    setApplied((s) => new Set(s).add(key));
  }

  const row = (key: string, label: string, value: ReactNode, patch: Partial<FormState> | null) => (
    <div key={key} className="flex items-start gap-3 border-b py-2 last:border-0">
      <div className="min-w-0 flex-1">
        <p className="text-muted-foreground text-xs">{label}</p>
        <div className="text-sm whitespace-pre-wrap">{value}</div>
      </div>
      {patch && (
        <Button type="button" size="sm" variant={applied.has(key) ? "ghost" : "outline"} onClick={() => apply(key, patch)}>
          {applied.has(key) ? <Check /> : null} {applied.has(key) ? tx("qb2.diterapkan") : tx("qb2.terapkan")}
        </Button>
      )}
    </div>
  );

  return (
    <div className="rounded-lg border border-violet-500/30 bg-violet-500/5 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">
          <span className="font-medium">{tx("qb2.ai_assistant")}</span>
          <span className="text-muted-foreground"> {tx("qb2.mengisi_kategori_terjemahan_penjelasan_d")}</span>
        </p>
        <Button type="button" size="sm" onClick={() => void run()} disabled={busy || !ready}>
          {busy ? <Loader2 className="animate-spin" /> : <Sparkles />} {res ? tx("qb2.analisis_ulang") : tx("qb2.analisis_dengan_ai")}
        </Button>
      </div>
      {!ready && <p className="text-muted-foreground mt-1 text-xs">{tx("qb2.isi_teks_soal_dan_semua")}</p>}
      {res && (
        <div className="mt-3 space-y-2">
          {res.issues.length > 0 && (
            <Alert>
              <AlertTriangle />
              <AlertTitle>{tx("qb2.catatan_kualitas_soal")}</AlertTitle>
              <AlertDescription>
                <ul className="list-disc pl-4">
                  {res.issues.map((i) => (
                    <li key={i}>{i}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          )}
          {res.answer_conflict && (
            <Alert variant="destructive">
              <AlertTriangle />
              <AlertTitle>{tx("qb2.ai_memilih_jawaban_berbeda_nomor")} {res.suggested_position}</AlertTitle>
              <AlertDescription>{tx("qb2.periksa_lagi_kunci_jawabanmu_kunci")}</AlertDescription>
            </Alert>
          )}
          <div className="bg-background rounded-md border px-3">
            {row(
              "meta",
              tx("qb2.kategori_tipe_kesulitan"),
              `${L.category(res.category)} · ${L.questionType(res.question_type)} · ${L.difficulty(res.difficulty)}`,
              { category: res.category, question_type: res.question_type ?? f.question_type, difficulty: res.difficulty },
            )}
            {res.reading && row("reading", tx("qb2.bacaan_hiragana_analisis_morfologi_bukan"), <span lang="ja">{res.reading}</span>, { reading: res.reading, generated: { ...f.generated, reading: { value: res.reading, origin: "analyzer" } } })}
            {row("translation", tx("qb2.terjemahan"), res.translation_id, {
              translation_id: res.translation_id,
              generated: { ...f.generated, translation_id: { value: res.translation_id, origin: "ai_generated" } },
            })}
            {row("explanation", tx("qb2.penjelasan_jawaban"), res.explanation_id, {
              explanation: res.explanation_id,
              generated: { ...f.generated, explanation: { value: res.explanation_id, origin: "ai_generated" } },
            })}
            {f.correct_position === null &&
              res.suggested_position &&
              row(
                "answer",
                tx("qb2.ai_suggested_answer_requires_verificatio"),
                tx("qb2.nomor_suggested_position_suggested_posit", { suggested_position: res.suggested_position, opt: f.options[res.suggested_position - 1] }),
                { correct_position: res.suggested_position },
              )}
            {res.grammar_patterns.length > 0 &&
              row(
                "grammar",
                tx("qb2.pola_grammar"),
                res.grammar_patterns.join(", ") + (res.grammar_ids.length ? "" : tx("qb2.belum_ada_di_grammar_library")),
                res.grammar_ids.length ? { grammar_ids: Array.from(new Set([...f.grammar_ids, ...res.grammar_ids])) } : null,
              )}
          </div>
          <p className="text-muted-foreground text-xs">{tx("qb2.saran_dari")} {res.model}{tx("qb2.periksa_sebelum_menyimpan")}</p>
        </div>
      )}
    </div>
  );
}
