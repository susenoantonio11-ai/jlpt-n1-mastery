"use client";

import { useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Check, Loader2, RotateCcw, ShieldCheck, Wand2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import { ACTIVE_STATUSES, jobSchema, type JobStatus, type TranscriptionJob } from "@/lib/transcription-schemas";
import { cn } from "@/lib/utils";
import { tNow, useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";

const card =
  "space-y-3 rounded-2xl border border-[#f1d6cb] bg-white/85 p-4 dark:border-white/10 dark:bg-white/5";
const select =
  "h-9 w-full rounded-full border border-[#f1d6cb] bg-white px-3 text-sm dark:border-white/10 dark:bg-white/5";

/** A. Pengaturan transkripsi: bahasa, model, segmentasi topik. */
export function TranscriptionSettings({
  mediaId,
  job,
  busy,
  onQueued,
}: {
  mediaId: string;
  job: TranscriptionJob | null;
  busy: boolean;
  onQueued: (j: TranscriptionJob) => void;
}) {
  const { t } = useI18n();
  const [language, setLanguage] = useState(job?.language ?? "auto");
  const [model, setModel] = useState(job?.model_name ?? "small");
  const [topics, setTopics] = useState(job?.enable_topics ?? true);
  const [sending, setSending] = useState(false);

  async function start() {
    setSending(true);
    try {
      const j = await api("/media/transcriptions", jobSchema, {
        method: "POST",
        body: { media_id: mediaId, language, model, enable_topics: topics },
      });
      onQueued(j);
      toast.success(tNow("trx.settings.queuedToast"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tNow("trx.loadFailed"));
    } finally {
      setSending(false);
    }
  }

  return (
    <section className={card} data-testid="trx-settings">
      <h3 className="font-semibold">{t("trx.settings.title")}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="trx-language">{t("trx.settings.language")}</Label>
          <select
            id="trx-language"
            className={select}
            value={language}
            disabled={busy}
            onChange={(e) => setLanguage(e.target.value)}
          >
            {(["auto", "id", "ja"] as const).map((l) => (
              <option key={l} value={l}>
                {t(`trx.settings.lang.${l}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="trx-model">{t("trx.settings.model")}</Label>
          <select
            id="trx-model"
            className={select}
            value={model}
            disabled={busy}
            onChange={(e) => setModel(e.target.value)}
          >
            {(["small", "medium"] as const).map((m) => (
              <option key={m} value={m}>
                {t(`trx.settings.modelOpt.${m}`)}
              </option>
            ))}
          </select>
        </div>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1 accent-[#bd252d]"
          checked={topics}
          disabled={busy}
          onChange={(e) => setTopics(e.target.checked)}
          data-testid="trx-enable-topics"
        />
        <span>
          <span className="font-medium">{t("trx.settings.topics")}</span>
          <span className="text-muted-foreground block text-xs">{t("trx.settings.topicsHint")}</span>
        </span>
      </label>
      <p className="text-muted-foreground flex gap-2 text-xs">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-[#bd252d]" />
        {t("trx.settings.privacy")}
      </p>
      <Button
        className="vk-red rounded-full text-white"
        disabled={busy || sending}
        onClick={() => void start()}
        data-testid="trx-start"
      >
        {sending ? <Loader2 className="animate-spin" /> : <Wand2 />}
        {job ? t("trx.settings.restart") : t("trx.settings.start")}
      </Button>
    </section>
  );
}

const STEPS: JobStatus[] = ["queued", "extracting", "transcribing", "segmenting", "completed"];

function ago(iso: string | null, locale: string): string {
  if (!iso) return "";
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (diff < 60) return rtf.format(-Math.round(diff), "second");
  if (diff < 3600) return rtf.format(-Math.round(diff / 60), "minute");
  if (diff < 86400) return rtf.format(-Math.round(diff / 3600), "hour");
  return rtf.format(-Math.round(diff / 86400), "day");
}

function duration(sec: number): string {
  const s = Math.round(sec);
  const m = Math.floor(s / 60);
  return m ? `${m} min ${s % 60} s` : `${s} s`;
}

/** B. Status pemrosesan: progress bar, tahap, pesan error, batal dan coba lagi. */
export function ProcessingStatus({
  job,
  loaded,
  onChange,
}: {
  job: TranscriptionJob | null;
  loaded: boolean;
  onChange: (j: TranscriptionJob) => void;
}) {
  const { t, locale } = useI18n();
  const [acting, setActing] = useState(false);
  if (!loaded) {
    return (
      <section className={card}>
        <Loader2 className="size-4 animate-spin text-[#bd252d]" />
      </section>
    );
  }
  if (!job) return <section className={cn(card, "hidden lg:block")} aria-hidden />;

  const active = ACTIVE_STATUSES.includes(job.status);
  const stepIdx = STEPS.indexOf(job.status);
  // Worker yang menyala mengambil job dalam hitungan detik. Bila lebih dari 45 dtk masih antre,
  // worker sedang mati atau sibuk memproses job lain.
  const workerStale = job.status === "queued" && (job.queued_seconds ?? 0) > 45;
  const took = typeof job.metrics.total_s === "number" ? job.metrics.total_s : null;

  async function act(kind: "cancel" | "retry") {
    if (!job) return;
    setActing(true);
    try {
      onChange(await api(`/media/transcriptions/${job.id}/${kind}`, jobSchema, { method: "POST" }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tNow("trx.loadFailed"));
    } finally {
      setActing(false);
    }
  }

  return (
    <section className={card} data-testid="trx-status" data-status={job.status}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{t("trx.status.title")}</h3>
        <span
          className={cn(
            "rounded-full px-2.5 py-0.5 text-xs font-semibold",
            job.status === "completed" && "bg-[#e7f3e8] text-[#2f6b3a]",
            job.status === "failed" && "bg-[#fde3e1] text-[#a3172a]",
            job.status === "cancelled" && "bg-muted text-muted-foreground",
            active && "bg-[#fbe9e4] text-[#a3172a]",
          )}
        >
          {t(`trx.status.${job.status}` as I18nKey)}
        </span>
      </div>
      <div
        className="h-2.5 overflow-hidden rounded-full bg-[#fbe9e4] dark:bg-white/10"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={job.progress}
      >
        <div className="vk-red h-full rounded-full transition-all" style={{ width: `${job.progress}%` }} />
      </div>
      <p className="flex justify-between text-xs">
        <span className="text-muted-foreground truncate">
          {job.cancel_requested && active ? t("trx.status.cancelling") : job.stage_message}
        </span>
        <span className="font-semibold">{job.progress}%</span>
      </p>
      <ol className="grid grid-cols-2 gap-1.5 text-xs sm:grid-cols-4">
        {(["extracting", "transcribing", "segmenting", "completed"] as const)
          .filter((s) => s !== "segmenting" || job.enable_topics)
          .map((s) => {
            const idx = STEPS.indexOf(s);
            const done = job.status === "completed" || (stepIdx > idx && stepIdx >= 0);
            const current = job.status === s;
            return (
              <li
                key={s}
                className={cn(
                  "flex items-center gap-1.5 rounded-full border px-2 py-1",
                  done && "border-transparent bg-[#fbe9e4] text-[#a3172a] dark:bg-white/10",
                  current && "border-[#bd252d] font-semibold",
                )}
              >
                {done ? (
                  <Check className="size-3.5" />
                ) : current ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <span className="size-3.5 rounded-full border" />
                )}
                {t(`trx.status.${s}`)}
              </li>
            );
          })}
      </ol>
      {job.status === "queued" && job.queue_position ? (
        <p className="text-xs">{t("trx.status.queuePos", { n: job.queue_position })}</p>
      ) : null}
      {workerStale && (
        <p className="flex gap-2 rounded-xl bg-[#fff5e6] p-2 text-xs text-[#7a4a10] dark:bg-white/5 dark:text-[#f0d3a6]" data-testid="trx-worker-offline">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {t("trx.status.workerOffline")}
            {job.worker_last_seen ? ` ${t("trx.status.workerSeen", { time: ago(job.worker_last_seen, locale) })}` : ""}
          </span>
        </p>
      )}
      {job.error_message && job.status !== "completed" && (
        <p className="rounded-xl bg-[#fde3e1] p-2 text-xs text-[#a3172a] dark:bg-[#bd252d]/20 dark:text-[#ffb3b9]" data-testid="trx-error">
          {job.error_message}
        </p>
      )}
      <div className="text-muted-foreground flex flex-wrap gap-x-3 text-xs">
        {job.attempts > 0 && <span>{t("trx.status.attempt", { n: job.attempts, max: job.max_attempts })}</span>}
        {job.detected_language && (
          <span>
            {t("trx.status.detected", {
              lang: t(`trx.status.detectedLang.${job.detected_language}` as I18nKey),
            })}
          </span>
        )}
        {took !== null && <span>{t("trx.status.took", { time: duration(took) })}</span>}
      </div>
      <div className="flex gap-2">
        {active && !job.cancel_requested && (
          <Button size="sm" variant="outline" className="rounded-full" disabled={acting} onClick={() => void act("cancel")}>
            <X />
            {t("trx.status.cancel")}
          </Button>
        )}
        {(job.status === "failed" || job.status === "cancelled") && (
          <Button size="sm" variant="outline" className="rounded-full" disabled={acting} onClick={() => void act("retry")} data-testid="trx-retry">
            <RotateCcw />
            {t("trx.status.retry")}
          </Button>
        )}
      </div>
    </section>
  );
}
