"use client";

import { CloudExclamationPoint, CloudCheck, Loader2 } from "lucide-react";
import { useI18n } from "@/lib/i18n/auth-i18n";
import type { SaveState } from "./use-choukai-attempt";

/** Status simpan otomatis ke database, ditampilkan di samping tombol navigasi. */
export function SaveIndicator({ state }: { state: SaveState }) {
  const { t } = useI18n();
  if (state === "idle") return null;
  return (
    <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs" data-testid="save-state" aria-live="polite">
      {state === "saving" && <><Loader2 className="size-3.5 animate-spin" /> {t("choukai.saving")}</>}
      {state === "saved" && <><CloudCheck className="size-3.5 text-emerald-600" /> {t("choukai.autoSaved")}</>}
      {state === "error" && <><CloudExclamationPoint className="text-destructive size-3.5" /> {t("choukai.saveRetry")}</>}
    </span>
  );
}
