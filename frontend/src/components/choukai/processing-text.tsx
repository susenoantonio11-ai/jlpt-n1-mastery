"use client";

import { Loader2 } from "lucide-react";
import type { ChoukaiExamSummary } from "@/lib/choukai-schemas";
import { useI18n } from "@/lib/i18n/auth-i18n";

/** Tahap pemrosesan otomatis dalam kalimat: transkripsi berjalan, menunggu worker, atau gagal. */
export function ProcessingText({ e }: { e: ChoukaiExamSummary }) {
  const { t } = useI18n();
  if (e.status === "failed" || e.processing_stage === "failed" || e.processing_stage === "cancelled")
    return <>{t("choukai.processingFailed")}{e.processing_message ? ` (${e.processing_message})` : ""}</>;
  if (e.processing_stage === "queued") return <>{t("choukai.processingQueued")}</>;
  return (
    <>
      <Loader2 className="mr-1 inline size-3 animate-spin" />
      {t("choukai.processingRunning", { pct: e.processing_progress ?? 0 })}
      {e.processing_message ? ` · ${e.processing_message}` : ""}
    </>
  );
}
