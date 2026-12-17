"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, Play } from "lucide-react";
import { api } from "@/lib/api";
import { processOutSchema, type StudioDetail } from "@/lib/content-studio-schemas";
import { useI18n } from "@/lib/i18n/auth-i18n";
import { importConfigSchema, type ImportConfig } from "@/lib/import-schemas";

/** Mulai proses file paket yang belum diproses (ekstraksi dokumen, transkripsi audio/video). Tidak menerbitkan. */
export function ProcessBox({ item, onDone }: { item: StudioDetail; onDone: (d: StudioDetail) => void }) {
  const { t } = useI18n();
  const [config, setConfig] = useState<ImportConfig | null>(null);
  const [rights, setRights] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api("/imports/config", importConfigSchema)
      .then(setConfig)
      .catch(() => setConfig(null));
  }, []);
  const ai = config?.ai_configured ?? false;
  const hasDoc = item.files.some((f) => f.source === "document");
  const needsConsent = ai && hasDoc;

  async function start() {
    setBusy(true);
    try {
      const out = await api(`/content-studio/items/${item.id}/process`, processOutSchema, {
        method: "POST",
        body: { rights_confirmed: rights, use_ai: ai, ai_consent: consent, vision: false },
      });
      const failed = out.started.filter((s) => s.status === "failed");
      if (failed.length) toast.warning(t("cs2.processPartial", { msg: failed.map((f) => f.message).filter(Boolean).join(" ") }));
      else toast.success(t("cs2.processStarted"));
      onDone(out.item);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("cs.actionError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 text-sm" data-testid="cs-process-box">
      <p className="text-[var(--cs-muted)]">{t("cs.noJobs")}</p>
      <label className="flex items-start gap-2 text-xs">
        <input type="checkbox" className="cs-check mt-0.5" checked={rights} onChange={(e) => setRights(e.target.checked)} />
        <span>{t("cs2.rights")}</span>
      </label>
      {needsConsent && (
        <label className="flex items-start gap-2 text-xs">
          <input type="checkbox" className="cs-check mt-0.5" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>{t("cs2.consent", { provider: config?.ai_provider ?? "AI" })}</span>
        </label>
      )}
      <button
        type="button"
        className="cs-primary"
        disabled={busy || !rights || (needsConsent && !consent)}
        onClick={() => void start()}
        data-testid="cs-process-start"
      >
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Play className="size-4" aria-hidden />}
        {t("cs2.startProcessing")}
      </button>
    </div>
  );
}
