"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Bot, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api";
import { enrichOutSchema, KEY_STATUS_LABEL } from "@/lib/ai-schemas";
import type { Explanation, QuestionDetail } from "@/lib/question-schemas";

type Vocab = { word: string; reading: string; meaning_id: string; note_id?: string | null };
type GrammarItem = { pattern: string; meaning_id: string; explanation_id: string; example_ja: string; example_id: string };
type OptionNote = { position: number; note_id: string };

const AI_KINDS = ["distractors", "sentence_analysis", "vocabulary", "grammar", "exam_strategy"];

function arr<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

function text(e: Explanation | undefined): string | null {
  const t = e?.content.text;
  return typeof t === "string" && t.trim() ? t : null;
}

export function EnrichmentPanel({ question: q, onChanged }: { question: QuestionDetail; onChanged: (q: QuestionDetail) => void }) {
  const [busy, setBusy] = useState(false);
  const by = (kind: string) => q.explanations.find((e) => e.kind === kind && e.language === "id");
  const has = AI_KINDS.some((k) => by(k));
  const stale = q.explanations.some((e) => e.origin === "ai_generated" && e.content.stale === true);
  const distractors = by("distractors");
  const keyStatus = typeof distractors?.content.key_status === "string" ? distractors.content.key_status : null;
  const aiPos = typeof distractors?.content.answer_position === "number" ? distractors.content.answer_position : null;
  const model = q.explanations.find((e) => e.origin === "ai_generated")?.llm_model;

  async function run() {
    setBusy(true);
    try {
      const r = await api(`/questions/${q.id}/enrich`, enrichOutSchema, { method: "POST" });
      onChanged(r.question);
      if (r.skipped_human_content?.length) toast.info("Terjemahan/penjelasan yang kamu tulis sendiri tidak ditimpa AI.");
      if (r.key_status === "conflict") toast.warning("AI tidak setuju dengan kunci jawaban. Periksa soal ini.");
      else toast.success("Penjelasan AI siap");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "AI gagal menjelaskan soal");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Sparkles className="size-4 text-violet-600" /> Penjelasan AI
        </CardTitle>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" asChild>
            <Link href={`/tutor?question=${q.id}`}>
              <Bot /> Tanya AI Tutor
            </Link>
          </Button>
          <Button size="sm" onClick={() => void run()} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : has ? <RefreshCw /> : <Sparkles />}
            {has ? "Buat ulang" : "Jelaskan dengan AI"}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {!has && !busy && (
          <p className="text-muted-foreground">
            AI akan menerjemahkan soal, menjelaskan tiap pilihan, kosakata, grammar, dan strategi. Hasilnya ditandai
            &quot;Dibuat AI&quot; dan tidak mengubah kunci jawaban.
          </p>
        )}
        {busy && <p className="text-muted-foreground">AI sedang menganalisis soal, biasanya 10 sampai 30 detik...</p>}
        {has && (
          <>
            <p className="text-muted-foreground text-xs">
              Dibuat AI{model ? ` (${model})` : ""}. Perlu ditinjau, bisa keliru.
            </p>
            {stale && (
              <Alert>
                <AlertTriangle />
                <AlertTitle>Penjelasan mungkin usang</AlertTitle>
                <AlertDescription>Soal sudah diubah setelah penjelasan ini dibuat. Tekan Buat ulang.</AlertDescription>
              </Alert>
            )}
            {keyStatus && keyStatus !== "agrees" && (
              <Alert variant={keyStatus === "conflict" ? "destructive" : "default"}>
                <AlertTriangle />
                <AlertTitle>{KEY_STATUS_LABEL[keyStatus] ?? keyStatus}</AlertTitle>
                {aiPos && <AlertDescription>Pilihan menurut AI: nomor {aiPos}.</AlertDescription>}
              </Alert>
            )}
            <Section title="Analisis kalimat" body={text(by("sentence_analysis"))} />
            {arr<OptionNote>(distractors?.content.options).length > 0 && (
              <div>
                <h4 className="mb-2 font-medium">Pembahasan tiap pilihan</h4>
                <ol className="space-y-2">
                  {arr<OptionNote>(distractors?.content.options).map((n) => {
                    const opt = q.options.find((o) => o.position === n.position);
                    return (
                      <li key={n.position} className="rounded-md border p-2">
                        <span className="font-medium" lang="ja">
                          {n.position}. {opt?.text_ja}
                        </span>
                        {opt?.is_correct && <Badge className="ml-2">Kunci</Badge>}
                        <p className="text-muted-foreground mt-1">{n.note_id}</p>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}
            {arr<Vocab>(by("vocabulary")?.content.items).length > 0 && (
              <div>
                <h4 className="mb-2 font-medium">Kosakata</h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <tbody>
                      {arr<Vocab>(by("vocabulary")?.content.items).map((v) => (
                        <tr key={v.word} className="border-b last:border-0">
                          <td className="py-1.5 pr-3 font-medium" lang="ja">
                            <ruby>
                              {v.word}
                              <rt>{v.reading}</rt>
                            </ruby>
                          </td>
                          <td className="py-1.5">
                            {v.meaning_id}
                            {v.note_id && <span className="text-muted-foreground block text-xs">{v.note_id}</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            {arr<GrammarItem>(by("grammar")?.content.items).length > 0 && (
              <div>
                <h4 className="mb-2 font-medium">Grammar</h4>
                <div className="space-y-2">
                  {arr<GrammarItem>(by("grammar")?.content.items).map((g) => (
                    <div key={g.pattern} className="rounded-md border p-3">
                      <p>
                        <span className="font-medium" lang="ja">
                          {g.pattern}
                        </span>{" "}
                        <span className="text-muted-foreground">{g.meaning_id}</span>
                      </p>
                      <p className="mt-1">{g.explanation_id}</p>
                      <p className="mt-1" lang="ja">
                        {g.example_ja}
                      </p>
                      <p className="text-muted-foreground">{g.example_id}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <Section title="Strategi ujian" body={text(by("exam_strategy"))} />
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Section({ title, body }: { title: string; body: string | null }) {
  if (!body) return null;
  return (
    <div>
      <h4 className="mb-1 font-medium">{title}</h4>
      <p className="whitespace-pre-wrap">{body}</p>
    </div>
  );
}
