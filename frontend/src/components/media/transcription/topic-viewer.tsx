"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Combine, Loader2, Pencil, Play, Scissors, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import {
  stamp,
  topicSchema,
  topicsSchema,
  type Segment,
  type Topic,
  type TranscriptionJob,
  type TranscriptResult,
} from "@/lib/transcription-schemas";
import { cn } from "@/lib/utils";
import { tNow, useI18n } from "@/lib/i18n/auth-i18n";
import { activeSegmentId, ExportMenu, SegmentRow } from "./transcript-viewer";

/** D. Topic Viewer: daftar topik, ringkasan, kata kunci, segmen terkait, edit, gabung, pisah. */
export function TopicViewer({
  job,
  result,
  topics,
  now,
  onSeek,
  onTopics,
  onSegment,
}: {
  job: TranscriptionJob | null;
  result: TranscriptResult | null;
  topics: Topic[];
  now: number;
  onSeek: (t: number) => void;
  onTopics: (t: Topic[]) => void;
  onSegment: (s: Segment) => void;
}) {
  const { t } = useI18n();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [checked, setChecked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<{ title: string; summary: string } | null>(null);
  const segById = useMemo(() => new Map((result?.segments ?? []).map((s) => [s.id, s])), [result]);

  if (!job || !result || topics.length === 0) {
    return (
      <p className="text-muted-foreground rounded-2xl border border-dashed border-[#f1d6cb] p-6 text-center text-sm" data-testid="trx-topics-empty">
        {result ? t("trx.topics.empty") : t("trx.transcript.empty")}
      </p>
    );
  }
  const jobId = job.id;
  const current = topics.find((x) => x.id === activeId) ?? topics[0];
  const playing = activeSegmentId(result.segments, now);
  const segs = current.segment_ids.map((id) => segById.get(id)).filter((s) => s !== undefined);

  async function run(fn: () => Promise<Topic[]>, done: string) {
    setBusy(true);
    try {
      onTopics(await fn());
      toast.success(done);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tNow("trx.loadFailed"));
    } finally {
      setBusy(false);
    }
  }

  const merge = () =>
    run(async () => {
      const r = await api(`/media/transcriptions/${jobId}/topics/merge`, topicsSchema, {
        method: "POST",
        body: { topic_ids: checked },
      });
      setChecked([]);
      return r.topics;
    }, tNow("trx.topics.merged"));

  const split = (segmentId: string) =>
    run(async () => {
      const r = await api(`/media/transcriptions/${jobId}/topics/${current.id}/split`, topicsSchema, {
        method: "POST",
        body: { segment_id: segmentId },
      });
      return r.topics;
    }, tNow("trx.topics.splitDone"));

  const saveEdit = () =>
    edit &&
    run(async () => {
      const u = await api(`/media/transcriptions/${jobId}/topics/${current.id}`, topicSchema, {
        method: "PATCH",
        body: { title: edit.title.trim() || current.title, summary: edit.summary },
      });
      setEdit(null);
      return topics.map((x) => (x.id === u.id ? u : x));
    }, tNow("trx.topics.saved"));

  return (
    <section className="space-y-3" role="tabpanel" data-testid="trx-topics">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground flex gap-2 text-xs">
          <Sparkles className="mt-0.5 size-3.5 shrink-0 text-[#bd252d]" />
          {t("trx.topics.extractive")}
        </p>
        <ExportMenu jobId={jobId} />
      </div>
      <div className="grid gap-3 lg:grid-cols-[minmax(240px,0.85fr)_minmax(0,1.6fr)]">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">
              {t("trx.topics.list")} · {t("trx.topics.count", { n: topics.length })}
            </h3>
            <Button
              size="sm"
              variant="outline"
              className="rounded-full"
              disabled={checked.length < 2 || busy}
              onClick={() => void merge()}
              data-testid="trx-merge"
            >
              <Combine />
              {t("trx.topics.merge", { n: checked.length })}
            </Button>
          </div>
          <p className="text-muted-foreground text-[11px]">{t("trx.topics.mergeHint")}</p>
          <ol className="max-h-[560px] space-y-2 overflow-y-auto pr-1">
            {topics.map((x) => (
              <li
                key={x.id}
                className={cn(
                  "flex gap-2 rounded-2xl border p-3 transition",
                  x.id === current.id
                    ? "border-[#bd252d] bg-white shadow-sm dark:bg-white/10"
                    : "border-[#f1d6cb] bg-white/80 dark:border-white/10 dark:bg-white/5",
                )}
              >
                <input
                  type="checkbox"
                  className="mt-1 accent-[#bd252d]"
                  aria-label={`${t("trx.topics.select")}: ${x.title}`}
                  checked={checked.includes(x.id)}
                  onChange={(e) =>
                    setChecked((c) => (e.target.checked ? [...c, x.id] : c.filter((i) => i !== x.id)))
                  }
                />
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left"
                  onClick={() => {
                    setActiveId(x.id);
                    setEdit(null);
                    onSeek(x.start_time);
                  }}
                  data-testid="trx-topic"
                >
                  <span className="text-xs font-semibold text-[#bd252d] tabular-nums">
                    {x.sequence_number + 1}. {stamp(x.start_time)} - {stamp(x.end_time)}
                  </span>
                  <span className="block font-semibold leading-snug">{x.title}</span>
                  <span className="text-muted-foreground block text-xs">
                    {t("trx.topics.segCount", { n: x.segment_ids.length })}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </div>

        <article className="space-y-3 rounded-2xl border border-[#f1d6cb] bg-white/85 p-4 dark:border-white/10 dark:bg-white/5" data-testid="trx-topic-detail">
          {edit ? (
            <div className="space-y-2">
              <Input
                value={edit.title}
                maxLength={200}
                aria-label={t("trx.topics.editTitle")}
                onChange={(e) => setEdit({ ...edit, title: e.target.value })}
              />
              <Textarea
                rows={4}
                value={edit.summary}
                aria-label={t("trx.topics.editSummary")}
                onChange={(e) => setEdit({ ...edit, summary: e.target.value })}
              />
              <div className="flex gap-2">
                <Button size="sm" className="vk-red rounded-full text-white" disabled={busy} onClick={() => void saveEdit()}>
                  {busy && <Loader2 className="animate-spin" />}
                  {t("trx.transcript.save")}
                </Button>
                <Button size="sm" variant="ghost" className="rounded-full" onClick={() => setEdit(null)}>
                  {t("trx.transcript.cancel")}
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-[#bd252d] tabular-nums">
                    {stamp(current.start_time)} - {stamp(current.end_time)}
                  </p>
                  <h3 className="font-serif-jp text-lg leading-snug font-semibold">
                    {current.title}
                    {current.title_edited && (
                      <span className="ml-2 align-middle rounded-full bg-[#eef2f7] px-2 text-[11px] font-normal text-[#3d4a5c]">
                        {t("trx.topics.edited")}
                      </span>
                    )}
                  </h3>
                </div>
                <Button size="icon-sm" variant="ghost" className="rounded-full" aria-label={t("trx.topics.play")} onClick={() => onSeek(current.start_time)}>
                  <Play />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  className="rounded-full"
                  aria-label={t("trx.topics.editTitle")}
                  onClick={() => setEdit({ title: current.title, summary: current.summary })}
                >
                  <Pencil />
                </Button>
              </div>
              <div>
                <h4 className="text-muted-foreground text-xs font-semibold">{t("trx.topics.summary")}</h4>
                <p className="text-sm leading-relaxed whitespace-pre-wrap">{current.summary}</p>
              </div>
              {current.keywords.length > 0 && (
                <div className="space-y-1">
                  <h4 className="text-muted-foreground text-xs font-semibold">{t("trx.topics.keywords")}</h4>
                  <div className="flex flex-wrap gap-1.5">
                    {current.keywords.map((k) => (
                      <span key={k} className="rounded-full bg-[#fbe9e4] px-2.5 py-0.5 text-xs font-medium text-[#a3172a] dark:bg-white/10 dark:text-[#ffb3b9]">
                        {k}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
          <div className="space-y-1">
            <h4 className="text-muted-foreground text-xs font-semibold">
              {t("trx.topics.related")} · {t("trx.topics.segCount", { n: segs.length })}
            </h4>
            <ol className="max-h-[420px] space-y-0.5 overflow-y-auto">
              {segs.map((s, i) => (
                <SegmentRow
                  key={s.id}
                  seg={s}
                  jobId={jobId}
                  active={s.id === playing}
                  onSeek={onSeek}
                  onSaved={onSegment}
                  extra={
                    i > 0 ? (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        className="rounded-full"
                        disabled={busy}
                        aria-label={t("trx.topics.split")}
                        title={t("trx.topics.splitHint")}
                        onClick={() => void split(s.id)}
                      >
                        <Scissors />
                      </Button>
                    ) : null
                  }
                />
              ))}
            </ol>
          </div>
        </article>
      </div>
    </section>
  );
}
