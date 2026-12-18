"use client";

import { Cpu, Info, Loader2, Sparkles } from "lucide-react";
import { useI18n } from "@/lib/i18n/auth-i18n";
import type { ImportConfig } from "@/lib/import-schemas";

export type ExtractionMode = "local" | "ai";

/**
 * Dua tombol berdampingan untuk memulai proses: tanpa AI (OCR + detektor di VPS) atau dengan AI eksternal.
 * Admin bebas memilih per proses. Tombol AI hanya aktif bila API key AI sudah diisi di server, dan butuh
 * persetujuan pengiriman isi dokumen bila paket berisi dokumen.
 */
export function ExtractionModeButtons({
  config,
  hasDoc,
  consent,
  onConsent,
  disabled,
  busy,
  onStart,
}: {
  config: ImportConfig | null;
  hasDoc: boolean;
  consent: boolean;
  onConsent: (v: boolean) => void;
  disabled: boolean;
  busy: ExtractionMode | null;
  onStart: (mode: ExtractionMode) => void;
}) {
  const { t } = useI18n();
  const ai = config?.ai_configured ?? false;
  const provider =
    config?.ai_provider && config.ai_provider !== "none"
      ? config.ai_provider
      : "AI";
  const aiBlocked = !ai || (hasDoc && !consent);

  return (
    <div className="space-y-2 text-xs" data-testid="cs-mode">
      <p className="cs-label">{t("cs2.modeTitle")}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <button
          type="button"
          className="cs-primary justify-center"
          disabled={disabled || busy !== null}
          onClick={() => onStart("local")}
          data-testid="cs-start-local"
        >
          {busy === "local" ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Cpu className="size-4" aria-hidden />
          )}
          {t("cs2.processLocal")}
        </button>
        <button
          type="button"
          className="cs-primary justify-center"
          disabled={disabled || busy !== null || aiBlocked}
          onClick={() => onStart("ai")}
          title={ai ? undefined : t("cs2.aiKeyMissing")}
          data-testid="cs-start-ai"
        >
          {busy === "ai" ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Sparkles className="size-4" aria-hidden />
          )}
          {t("cs2.processAi")}
        </button>
      </div>
      <div className="grid gap-2 text-[var(--cs-muted)] sm:grid-cols-2">
        <p>
          {config && !config.local_ocr_available && hasDoc
            ? t("cs2.localOcrMissing", { msg: config.local_ocr_message ?? "" })
            : t("cs2.modeLocalHint")}
        </p>
        <p>{t("cs2.modeAiHint", { provider })}</p>
      </div>
      {!ai && (
        <p
          className="flex items-start gap-1.5 text-[var(--cs-muted)]"
          data-testid="cs-ai-key-missing"
        >
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {t("cs2.aiKeyMissing")}
        </p>
      )}
      {ai && hasDoc && (
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="cs-check mt-0.5"
            checked={consent}
            onChange={(e) => onConsent(e.target.checked)}
            data-testid="cs-consent"
          />
          <span>
            {t("cs2.aiConsentShort", { provider })}
            {config?.ai_data_notice && (
              <span className="mt-0.5 block">{config.ai_data_notice}</span>
            )}
          </span>
        </label>
      )}
    </div>
  );
}
