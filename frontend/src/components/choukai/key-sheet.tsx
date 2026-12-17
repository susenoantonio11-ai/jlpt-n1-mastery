"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { KeyRound, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { api, ApiError } from "@/lib/api";
import { examSchema, kanjiNumber, OPTION_LABELS, questionLabel, type ChoukaiExam } from "@/lib/choukai-schemas";
import { useI18n } from "@/lib/i18n/auth-i18n";
import { cn } from "@/lib/utils";
import { ProcessingText } from "./choukai-materials";

/** Status alur otomatis (transkripsi -> deteksi) dengan pembaruan berkala sampai selesai. */
export function ProcessingCard({ exam, busy, onRetry, onRefresh }: {
  exam: ChoukaiExam; busy: boolean; onRetry: () => void; onRefresh: () => void;
}) {
  const { t } = useI18n();
  const failed = exam.status === "failed" || exam.processing_stage === "failed" || exam.processing_stage === "cancelled";
  useEffect(() => {
    if (failed) return;
    const timer = setInterval(onRefresh, 10000);
    return () => clearInterval(timer);
  }, [failed, onRefresh]);
  return (
    <Card className="mb-4" data-testid="processing-card">
      <CardHeader className="pb-2"><CardTitle className="text-base">{t("choukai.processingTitle")}</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">{t("choukai.processingHint")}</p>
        {!failed && <Progress value={exam.processing_progress ?? 0} />}
        <p className={cn(failed && "text-destructive")}><ProcessingText e={exam} /></p>
        {failed && (
          <Button size="sm" onClick={onRetry} disabled={busy}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {t("choukai.retry")}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Lembar kunci cepat: isi kunci semua soal dari lembar jawaban resmi dalam satu layar. Kunci yang disimpan dari
 * sini bertanda terverifikasi dan langsung ikut ke Question Bank, sehingga soal bisa dipakai Practice Center.
 */
export function KeySheet({ exam, onSaved }: { exam: ChoukaiExam; onSaved: (e: ChoukaiExam) => void }) {
  const { t } = useI18n();
  const [keys, setKeys] = useState<Record<string, number | null>>({});
  const [saving, setSaving] = useState(false);
  const questions = exam.sections.flatMap((s) => s.questions.filter((q) => q.status !== "missing"));
  const value = (id: string, fallback: number | null) => (id in keys ? keys[id] : fallback);
  const dirty = Object.keys(keys).length;
  const keyed = questions.filter((q) => value(q.id, q.correct_option) != null).length;

  const save = async () => {
    setSaving(true);
    try {
      const e = await api(`/choukai/exams/${exam.id}/keys`, examSchema, { method: "PUT", body: { keys, source: "verified" } });
      setKeys({});
      onSaved(e);
      toast.success(t("choukai.keysSaved", { n: dirty }));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t("choukai.actionFailed"));
    } finally {
      setSaving(false);
    }
  };

  if (questions.length === 0) return null;
  return (
    <Card className="mb-4" data-testid="key-sheet">
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <KeyRound className="text-primary size-4" /> {t("choukai.keySheet")}
          <span className="text-muted-foreground text-sm font-normal">{t("choukai.keySheetCount", { n: keyed, total: questions.length })}</span>
        </CardTitle>
        <p className="text-muted-foreground text-sm">{t("choukai.keySheetHint")}</p>
      </CardHeader>
      <CardContent className="space-y-3">
        {exam.sections.map((s) => (
          <div key={s.id}>
            <p className="mb-1 text-sm font-semibold">Mondai {s.mondai_number} — 問題{kanjiNumber(s.mondai_number)}</p>
            <div className="flex flex-wrap gap-1.5">
              {s.questions.filter((q) => q.status !== "missing").map((q) => {
                const v = value(q.id, q.correct_option);
                return (
                  <label key={q.id} className={cn("flex items-center gap-1 rounded-lg border px-2 py-1 text-xs",
                    v != null ? "border-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30" : "bg-muted/40")}>
                    <span className="w-16 font-medium tabular-nums">{questionLabel(q)}</span>
                    <select aria-label={`Mondai ${s.mondai_number} ${questionLabel(q)}`} value={v ?? ""}
                      data-testid={`key-${s.mondai_number}-${q.question_number}${q.sub_number ? `-${q.sub_number}` : ""}`}
                      onChange={(e) => setKeys((k) => ({ ...k, [q.id]: e.target.value ? Number(e.target.value) : null }))}
                      className="bg-transparent">
                      <option value="">–</option>
                      {Array.from({ length: q.option_count }, (_, i) => (
                        <option key={i} value={i + 1}>{OPTION_LABELS[i]}</option>
                      ))}
                    </select>
                  </label>
                );
              })}
            </div>
          </div>
        ))}
        <Button onClick={() => void save()} disabled={!dirty || saving} data-testid="save-keys">
          {saving && <Loader2 className="size-4 animate-spin" />} {t("choukai.saveKeys", { n: dirty })}
        </Button>
      </CardContent>
    </Card>
  );
}
