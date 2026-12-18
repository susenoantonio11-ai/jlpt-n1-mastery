"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import {
  processOutSchema,
  type StudioDetail,
} from "@/lib/content-studio-schemas";
import { useI18n } from "@/lib/i18n/auth-i18n";
import { importConfigSchema, type ImportConfig } from "@/lib/import-schemas";
import {
  ExtractionModeButtons,
  type ExtractionMode,
} from "@/components/content-studio/extraction-mode-buttons";

/** Mulai proses file paket yang belum diproses (ekstraksi dokumen, transkripsi audio/video). Tidak menerbitkan.
 *  Admin memilih lewat dua tombol berdampingan: tanpa AI (lokal di VPS) atau dengan AI eksternal. */
export function ProcessBox({
  item,
  onDone,
}: {
  item: StudioDetail;
  onDone: (d: StudioDetail) => void;
}) {
  const { t } = useI18n();
  const [config, setConfig] = useState<ImportConfig | null>(null);
  const [rights, setRights] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState<ExtractionMode | null>(null);
  useEffect(() => {
    api("/imports/config", importConfigSchema)
      .then(setConfig)
      .catch(() => setConfig(null));
  }, []);
  const hasDoc = item.files.some((f) => f.source === "document");

  async function start(mode: ExtractionMode) {
    setBusy(mode);
    try {
      const out = await api(
        `/content-studio/items/${item.id}/process`,
        processOutSchema,
        {
          method: "POST",
          body: {
            rights_confirmed: rights,
            extraction_mode: mode,
            use_ai: mode === "ai",
            ai_consent: mode === "ai" && consent,
          },
        },
      );
      const failed = out.started.filter((s) => s.status === "failed");
      if (failed.length)
        toast.warning(
          t("cs2.processPartial", {
            msg: failed
              .map((f) => f.message)
              .filter(Boolean)
              .join(" "),
          }),
        );
      else toast.success(t("cs2.processStarted"));
      onDone(out.item);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("cs.actionError"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3 text-sm" data-testid="cs-process-box">
      <p className="text-[var(--cs-muted)]">{t("cs.noJobs")}</p>
      <label className="flex items-start gap-2 text-xs">
        <input
          type="checkbox"
          className="cs-check mt-0.5"
          checked={rights}
          onChange={(e) => setRights(e.target.checked)}
        />
        <span>{t("cs2.rights")}</span>
      </label>
      <ExtractionModeButtons
        config={config}
        hasDoc={hasDoc}
        consent={consent}
        onConsent={setConsent}
        disabled={!rights}
        busy={busy}
        onStart={(m) => void start(m)}
      />
    </div>
  );
}
