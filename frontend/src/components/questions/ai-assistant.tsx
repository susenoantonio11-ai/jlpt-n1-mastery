"use client";

import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { AlertTriangle, Check, Loader2, Sparkles } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { assistOutSchema, type AssistOut } from "@/lib/ai-schemas";
import { CATEGORY_LABEL } from "@/lib/labels";
import { DIFFICULTY_LABEL, QUESTION_TYPES } from "@/lib/question-schemas";
import type { FormState } from "./question-form";

/** Tombol AI Assistant di Manual Question Builder. Saran AI hanya diterapkan bila user menekan Terapkan. */
export function AIAssistant({ f, set }: { f: FormState; set: (patch: Partial<FormState>) => void }) {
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
      toast.error(e instanceof Error ? e.message : "AI Assistant gagal");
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
          {applied.has(key) ? <Check /> : null} {applied.has(key) ? "Diterapkan" : "Terapkan"}
        </Button>
      )}
    </div>
  );

  return (
    <div className="rounded-lg border border-violet-500/30 bg-violet-500/5 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">
          <span className="font-medium">AI Assistant</span>
          <span className="text-muted-foreground"> mengisi kategori, terjemahan, penjelasan, dan memeriksa kualitas soal.</span>
        </p>
        <Button type="button" size="sm" onClick={() => void run()} disabled={busy || !ready}>
          {busy ? <Loader2 className="animate-spin" /> : <Sparkles />} {res ? "Analisis ulang" : "Analisis dengan AI"}
        </Button>
      </div>
      {!ready && <p className="text-muted-foreground mt-1 text-xs">Isi teks soal dan semua pilihan jawaban dulu.</p>}
      {res && (
        <div className="mt-3 space-y-2">
          {res.issues.length > 0 && (
            <Alert>
              <AlertTriangle />
              <AlertTitle>Catatan kualitas soal</AlertTitle>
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
              <AlertTitle>AI memilih jawaban berbeda: nomor {res.suggested_position}</AlertTitle>
              <AlertDescription>Periksa lagi kunci jawabanmu. Kunci tidak diubah otomatis.</AlertDescription>
            </Alert>
          )}
          <div className="bg-background rounded-md border px-3">
            {row(
              "meta",
              "Kategori, tipe, kesulitan",
              `${CATEGORY_LABEL[res.category].id} · ${QUESTION_TYPES.find((t) => t.value === res.question_type)?.label ?? "tipe tidak jelas"} · ${DIFFICULTY_LABEL[res.difficulty]}`,
              { category: res.category, question_type: res.question_type ?? f.question_type, difficulty: res.difficulty },
            )}
            {res.reading && row("reading", "Bacaan hiragana (analisis morfologi, bukan AI)", <span lang="ja">{res.reading}</span>, { reading: res.reading, generated: { ...f.generated, reading: { value: res.reading, origin: "analyzer" } } })}
            {row("translation", "Terjemahan", res.translation_id, {
              translation_id: res.translation_id,
              generated: { ...f.generated, translation_id: { value: res.translation_id, origin: "ai_generated" } },
            })}
            {row("explanation", "Penjelasan jawaban", res.explanation_id, {
              explanation: res.explanation_id,
              generated: { ...f.generated, explanation: { value: res.explanation_id, origin: "ai_generated" } },
            })}
            {f.correct_position === null &&
              res.suggested_position &&
              row(
                "answer",
                "AI Suggested Answer (Requires Verification)",
                `Nomor ${res.suggested_position}: ${f.options[res.suggested_position - 1]}. Bila diterapkan, kunci tercatat sebagai pilihanmu, jadi pastikan sudah kamu periksa.`,
                { correct_position: res.suggested_position },
              )}
            {res.grammar_patterns.length > 0 &&
              row(
                "grammar",
                "Pola grammar",
                res.grammar_patterns.join(", ") + (res.grammar_ids.length ? "" : " (belum ada di Grammar Library)"),
                res.grammar_ids.length ? { grammar_ids: Array.from(new Set([...f.grammar_ids, ...res.grammar_ids])) } : null,
              )}
          </div>
          <p className="text-muted-foreground text-xs">Saran dari {res.model}. Periksa sebelum menyimpan.</p>
        </div>
      )}
    </div>
  );
}
