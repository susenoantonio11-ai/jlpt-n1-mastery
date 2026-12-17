"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowRight, CircleAlert, Inbox, Loader2, PencilLine, Play, RefreshCw, Rocket } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { useJobRunner } from "@/components/import/job-review";
import { api, ApiError } from "@/lib/api";
import { studioDetailSchema, type StudioDetail, type StudioItem, type StudioJob } from "@/lib/content-studio-schemas";
import { useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";
import { ACTIVE_STATUSES } from "@/lib/import-schemas";
import { cn } from "@/lib/utils";
import { CategoryCounts, ItemTable, StageBadge, TypeIcon } from "./studio-parts";

const k = (s: string) => s as I18nKey;
const TRX_ACTIVE = new Set(["queued", "extracting", "transcribing", "segmenting"]);
const isActive = (j: StudioJob) => (j.kind === "extraction" ? (ACTIVE_STATUSES as string[]).includes(j.status) : TRX_ACTIVE.has(j.status));

function Empty({ text }: { text: string }) {
  return (
    <div className="cs-empty">
      <Inbox className="mx-auto mb-2 size-6 text-[var(--cs-muted)]" aria-hidden />
      <p>{text}</p>
    </div>
  );
}

function Loading() {
  return (
    <div className="space-y-2" aria-busy>
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-16 rounded-xl" />
      ))}
    </div>
  );
}

/**
 * Ekstraksi dokumen berjalan per langkah (setiap langkah = satu permintaan ke backend). Selama tab ini terbuka,
 * langkah dijalankan otomatis memakai runner yang sama dengan halaman review Document Import (tidak diduplikasi).
 */
export function ExtractionRunner({ jobId, onDone }: { jobId: string; onDone: () => void }) {
  const { t } = useI18n();
  const runner = useJobRunner(jobId);
  const { run, running, job, error, waitLeft } = runner;
  useEffect(() => {
    void run().then(onDone);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sekali per job
  }, [jobId]);
  if (error) return <p className="text-xs text-red-700 dark:text-red-300">{error}</p>;
  return (
    <span className="flex items-center gap-2 text-xs text-[var(--cs-muted)]">
      {running && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
      {job ? t("cs2.extracting", { done: job.done_units, total: job.total_units }) : t("cs2.starting")}
      {waitLeft > 0 && <span>· {t("cs2.waiting", { s: waitLeft })}</span>}
    </span>
  );
}

function QueueCard({ item, onChange }: { item: StudioItem; onChange: () => void }) {
  const { t } = useI18n();
  const [d, setD] = useState<StudioDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    api(`/content-studio/items/${item.id}`, studioDetailSchema)
      .then(setD)
      .catch(() => setD(null));
  }, [item.id]);
  useEffect(() => {
    load();
  }, [load, item.updated_at, item.stage]);
  const anyActive = (d?.jobs ?? []).some(isActive);
  useEffect(() => {
    if (!anyActive) return;
    const id = setInterval(load, 6000);
    return () => clearInterval(id);
  }, [anyActive, load]);

  async function retry() {
    setBusy(true);
    try {
      setD(await api(`/content-studio/items/${item.id}/retry`, studioDetailSchema, { method: "POST" }));
      toast.success(t("cs.retried"));
      onChange();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : t("cs.actionError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="cs-card p-4" data-testid="cs-queue-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <Link href={`/resources/content-studio/${item.id}`} className="cs-row-link flex min-w-0 items-center gap-3">
          <span className="cs-icon">
            <TypeIcon item={item} className="size-4" />
          </span>
          <span className="min-w-0">
            <span className="block truncate font-semibold text-[var(--cs-title)]">{item.title}</span>
            <span className="flex flex-wrap items-center gap-2 text-xs text-[var(--cs-muted)]">
              {item.jlpt_level ? <span className="cs-level-tag">N{item.jlpt_level}</span> : t("cs.unassigned")}
              <CategoryCounts counts={item.category_counts} targets={item.target_categories} />
            </span>
          </span>
        </Link>
        <div className="flex items-center gap-2">
          <StageBadge stage={item.stage} />
          {(d?.jobs ?? []).some((j) => j.retryable) && (
            <button type="button" className="cs-ghost h-8! px-3! text-xs" onClick={() => void retry()} disabled={busy}>
              <RefreshCw className="size-3.5" aria-hidden /> {t("cs.retryJobs")}
            </button>
          )}
          {item.stage === "uploaded" && (
            <Link href={`/resources/content-studio/${item.id}`} className="cs-primary h-8! px-3! text-xs">
              <Play className="size-3.5" aria-hidden /> {t("cs2.startProcessing")}
            </Link>
          )}
        </div>
      </div>
      {item.stage_reason && <p className="mt-2 text-xs text-[var(--cs-muted)]">{item.stage_reason}</p>}
      {d === null ? (
        <Skeleton className="mt-3 h-8 rounded-lg" />
      ) : d.jobs.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {d.jobs.map((j) => (
            <li key={j.id} className="rounded-lg border border-[var(--cs-border)] p-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 truncate">
                  <b>{t(k(`cs.job.${j.kind}`))}</b> · {j.file_title}
                </span>
                <span className="text-[var(--cs-muted)]">
                  {t(k(`cs.jobStatus.${j.status}`))} · {j.progress}%
                </span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--cs-soft)]" role="progressbar" aria-valuenow={j.progress} aria-valuemin={0} aria-valuemax={100} aria-label={t(k(`cs.job.${j.kind}`))}>
                <div className={cn("h-full transition-[width]", j.status === "failed" ? "bg-red-500" : "bg-[var(--cs-accent)]")} style={{ width: `${j.progress}%` }} />
              </div>
              {j.stage_message && <p className="mt-1 text-[var(--cs-muted)]">{j.stage_message}</p>}
              {j.error && <p className="mt-1 text-red-700 dark:text-red-300">{j.error}</p>}
              {j.kind === "extraction" && isActive(j) && (
                <div className="mt-1.5">
                  <ExtractionRunner
                    jobId={j.id}
                    onDone={() => {
                      load();
                      onChange();
                    }}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function ProcessingQueue({ items, onChange }: { items: StudioItem[] | null; onChange: () => void }) {
  const { t } = useI18n();
  return (
    <section aria-labelledby="cs-q-title" className="cs-card p-5" data-testid="cs-processing">
      <h2 id="cs-q-title" className="cs-h2">
        {t("cs2.tab.queue")}
      </h2>
      <p className="mb-4 text-xs text-[var(--cs-muted)]">{t("cs2.queueHint")}</p>
      {items === null ? <Loading /> : items.length === 0 ? <Empty text={t("cs2.queueEmpty")} /> : (
        <ul className="space-y-3">
          {items.map((i) => (
            <QueueCard key={i.id} item={i} onChange={onChange} />
          ))}
        </ul>
      )}
    </section>
  );
}

export function ReviewTab({ items }: { items: StudioItem[] | null }) {
  const { t } = useI18n();
  return (
    <section aria-labelledby="cs-r-title" className="cs-card p-5" data-testid="cs-review">
      <h2 id="cs-r-title" className="cs-h2">
        {t("cs2.tab.review")}
      </h2>
      <p className="mb-4 text-xs text-[var(--cs-muted)]">{t("cs2.reviewHint")}</p>
      {items === null ? <Loading /> : items.length === 0 ? <Empty text={t("cs2.reviewEmpty")} /> : (
        <ItemTable
          items={items}
          action={(i) => (
            <Link href={`/resources/content-studio/${i.id}`} className="cs-primary h-8! px-3! text-xs">
              <PencilLine className="size-3.5" aria-hidden /> {t("cs.review")}
            </Link>
          )}
        />
      )}
      {items?.some((i) => i.stage_reason) && (
        <ul className="mt-4 space-y-1 text-xs text-[var(--cs-muted)]">
          {items
            .filter((i) => i.stage_reason)
            .map((i) => (
              <li key={i.id} className="flex items-start gap-1.5">
                <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-600" aria-hidden />
                <span>
                  <b className="text-[var(--cs-text)]">{i.title}:</b> {i.stage_reason}
                </span>
              </li>
            ))}
        </ul>
      )}
    </section>
  );
}

export function PublishTab({ items, onChange }: { items: StudioItem[] | null; onChange: () => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState<string | null>(null);

  async function publish(i: StudioItem) {
    if (!i.jlpt_level) {
      toast.error(t("cs2.levelRequired"));
      return;
    }
    if (!window.confirm(t("cs2.publishConfirm", { title: i.title, level: i.jlpt_level }))) return;
    setBusy(i.id);
    try {
      await api(`/content-studio/items/${i.id}/publish`, studioDetailSchema, { method: "POST" });
      toast.success(t("cs2.publishedTo", { level: i.jlpt_level }));
      onChange();
    } catch (e) {
      const checks = e instanceof ApiError ? (e.extra?.checks as string[] | undefined) : undefined;
      toast.error(checks?.length ? checks.join(" ") : e instanceof Error ? e.message : t("cs.actionError"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="cs-p-title" className="cs-card p-5" data-testid="cs-publish-tab">
      <h2 id="cs-p-title" className="cs-h2">
        {t("cs2.tab.publish")}
      </h2>
      <p className="mb-4 text-xs text-[var(--cs-muted)]">{t("cs2.publishHint")}</p>
      {items === null ? <Loading /> : items.length === 0 ? <Empty text={t("cs2.publishEmpty")} /> : (
        <ItemTable
          items={items}
          action={(i) => (
            <span className="inline-flex items-center gap-2">
              <Link href={`/resources/content-studio/${i.id}`} className="cs-icon-btn" aria-label={t("cs2.viewItem", { title: i.title })}>
                <ArrowRight className="size-4" aria-hidden />
              </Link>
              <button
                type="button"
                className="cs-primary h-8! px-3! text-xs"
                disabled={busy !== null || !i.jlpt_level}
                title={i.jlpt_level ? t("cs2.willAppear", { level: i.jlpt_level }) : t("cs2.levelRequired")}
                onClick={() => void publish(i)}
                data-testid="cs-publish-row"
              >
                {busy === i.id ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Rocket className="size-3.5" aria-hidden />}
                {t("cs.publish")}
              </button>
            </span>
          )}
        />
      )}
    </section>
  );
}
