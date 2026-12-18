"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { BookOpen, Headphones, Layers, ListChecks, Loader2 } from "lucide-react";
import { StatusBadge } from "@/components/choukai/status-badge";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { api, ApiError } from "@/lib/api";
import { choukaiAdminPath, templateSchema, type ChoukaiTemplate } from "@/lib/choukai-schemas";
import { studioDetailSchema, type StudioDetail } from "@/lib/content-studio-schemas";
import { useI18n } from "@/lib/i18n/auth-i18n";

/**
 * Struktur Choukai sebagai bagian dari pipeline Content Studio (admin): transkripsi worker → deteksi Mondai/soal →
 * review rentang klip → Save ke Question Bank. Audio asli disimpan sekali; soal = rentang waktu pada audio itu.
 */
export function ChoukaiCard({ d, onDone }: { d: StudioDetail; onDone: (x: StudioDetail) => void }) {
  const { t } = useI18n();
  const [templates, setTemplates] = useState<ChoukaiTemplate[] | null>(null);
  const [templateId, setTemplateId] = useState("");
  const [busy, setBusy] = useState(false);
  const hasAudio = d.files.some((f) => f.source === "media" && (f.file_type === "audio" || f.file_type === "video"));
  const ck = d.choukai;

  useEffect(() => {
    if (ck || !hasAudio) return;
    api("/choukai/templates", templateSchema.array())
      .then((ts) => {
        setTemplates(ts);
        const match = ts.find((x) => d.jlpt_level && x.jlpt_level === d.jlpt_level) ?? ts[0];
        setTemplateId((cur) => cur || match?.id || "");
      })
      .catch(() => setTemplates([]));
  }, [ck, hasAudio, d.jlpt_level]);

  if (!ck && !hasAudio) return null;
  const tpl = templates?.find((x) => x.id === templateId);

  async function setup() {
    setBusy(true);
    try {
      onDone(await api(`/content-studio/items/${d.id}/choukai`, studioDetailSchema, { method: "POST", body: { template_id: templateId || null } }));
      toast.success(t("lst.cardCreated"));
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : t("cs.actionError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="cs-choukai" className="cs-card p-5" data-testid="cs-choukai">
      <h2 id="cs-choukai" className="cs-h2 mb-1 flex items-center gap-2">
        <Headphones className="size-4 text-[var(--cs-accent)]" aria-hidden /> Choukai 聴解
      </h2>
      <p className="mb-3 text-xs text-[var(--cs-muted)]">{t("lst.cardHint")}</p>
      {ck ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <StatusBadge status={ck.status} />
            <span>{t("choukai.detectedOf", { n: ck.detected_questions, total: ck.total_questions })}</span>
            {ck.review_count > 0 && <span className="font-semibold text-amber-700">· {t("choukai.reviewCount", { n: ck.review_count })}</span>}
          </div>
          <p className="text-xs text-[var(--cs-muted)]">
            {[ck.template_title, t("lst.inBank", { n: ck.question_bank_count, keyed: ck.question_bank_keyed })].filter(Boolean).join(" · ")}
          </p>
          {(ck.status === "processing" || ck.status === "failed") && (
            <p className="text-xs text-violet-700 dark:text-violet-300">
              {ck.status === "processing" && <Loader2 className="mr-1 inline size-3 animate-spin" aria-hidden />}
              {ck.processing_message ?? t(ck.status === "failed" ? "choukai.processingFailed" : "choukai.processingQueued")}
              {ck.processing_progress != null && ck.status === "processing" ? ` (${ck.processing_progress}%)` : ""}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Link href={choukaiAdminPath(ck.exam_id)} className="cs-primary h-9! px-3! text-xs" data-testid="cs-choukai-review">
              <ListChecks className="size-4" aria-hidden /> {t("lst.cardReview")}
            </Link>
            <Link href={choukaiAdminPath(ck.exam_id, true)} className="cs-ghost h-9! px-3! text-xs">
              <Layers className="size-4" aria-hidden /> {t("lst.cardEditor")}
            </Link>
            {(ck.status === "ready" || ck.status === "published") && (
              <Link href={`/practice/choukai/${ck.exam_id}/learn`} className="cs-ghost h-9! px-3! text-xs">
                <BookOpen className="size-4" aria-hidden /> {t("lst.cardPreview")}
              </Link>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <Label htmlFor="cs-ck-tpl">{t("choukai.template")}</Label>
          <NativeSelect id="cs-ck-tpl" value={templateId} onChange={(e) => setTemplateId(e.target.value)} disabled={!templates?.length}>
            {(templates ?? []).map((x) => (
              <option key={x.id} value={x.id}>{x.title}</option>
            ))}
          </NativeSelect>
          {tpl && (
            <p className="text-xs text-[var(--cs-muted)]">
              {tpl.sections.map((s) => `Mondai ${s.mondai}: ${s.question_count}`).join(" · ")} = {tpl.total_questions}
            </p>
          )}
          <button type="button" className="cs-primary" disabled={busy || !templates?.length} onClick={() => void setup()} data-testid="cs-choukai-setup">
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ListChecks className="size-4" aria-hidden />} {t("lst.cardSetup")}
          </button>
        </div>
      )}
    </section>
  );
}
