"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { BadgeCheck, Download, Loader2, Pencil, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import {
  exportUrl,
  resultSchema,
  segmentSchema,
  stamp,
  type Segment,
  type TranscriptionJob,
  type TranscriptResult,
} from "@/lib/transcription-schemas";
import { cn } from "@/lib/utils";
import { tNow, useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";

export const LOW_CONFIDENCE = 0.5;

export function Highlight({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>;
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded bg-[#f6d7a8] px-0.5 text-inherit">{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

export function ExportMenu({ jobId }: { jobId: string }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="trx-export">
      <span className="text-muted-foreground flex items-center gap-1 text-xs font-semibold">
        <Download className="size-3.5" />
        {t("trx.transcript.export")}
      </span>
      {(["txt", "docx", "srt", "vtt"] as const).map((f) => (
        <a
          key={f}
          href={exportUrl(jobId, f)}
          download
          className="rounded-full border border-[#f1d6cb] bg-white px-2.5 py-0.5 text-xs font-semibold text-[#a3172a] uppercase hover:bg-[#fbe9e4] dark:border-white/10 dark:bg-white/5 dark:text-[#ffb3b9]"
        >
          {f}
        </a>
      ))}
    </div>
  );
}

/** Satu baris segmen: timestamp (klik = putar), teks, edit inline. Dipakai juga di tab Topik. */
export function SegmentRow({
  seg,
  jobId,
  active,
  q = "",
  onSeek,
  onSaved,
  extra,
}: {
  seg: Segment;
  jobId: string;
  active: boolean;
  q?: string;
  onSeek: (t: number) => void;
  onSaved?: (s: Segment) => void;
  extra?: React.ReactNode;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(seg.text);
  const [saving, setSaving] = useState(false);
  const ref = useRef<HTMLLIElement>(null);

  async function save() {
    setSaving(true);
    try {
      const s = await api(`/media/transcriptions/${jobId}/segments/${seg.id}`, segmentSchema, {
        method: "PATCH",
        body: { text: draft },
      });
      onSaved?.(s);
      setEditing(false);
      toast.success(tNow("trx.transcript.saved"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tNow("trx.loadFailed"));
    } finally {
      setSaving(false);
    }
  }

  const low = seg.confidence !== null && seg.confidence < LOW_CONFIDENCE;
  return (
    <li
      ref={ref}
      data-segment-id={seg.id}
      data-active={active || undefined}
      className={cn(
        "group flex gap-3 rounded-xl px-2 py-2 transition",
        active ? "bg-[#fbe9e4] dark:bg-[#bd252d]/15" : "hover:bg-white/70 dark:hover:bg-white/5",
      )}
    >
      <button
        type="button"
        onClick={() => onSeek(seg.start_time)}
        aria-label={t("trx.transcript.jump", { time: stamp(seg.start_time) })}
        className="h-6 shrink-0 rounded-full px-2 font-mono text-xs font-semibold text-[#bd252d] tabular-nums hover:bg-[#fbe9e4] dark:text-[#ff9aa2]"
      >
        {stamp(seg.start_time)}
      </button>
      <div className="min-w-0 flex-1 space-y-1">
        {editing ? (
          <div className="space-y-2">
            <Textarea
              value={draft}
              rows={3}
              lang={seg.language ?? undefined}
              onChange={(e) => setDraft(e.target.value)}
              aria-label={t("trx.transcript.edit")}
            />
            <div className="flex gap-2">
              <Button
                size="sm"
                className="vk-red rounded-full text-white"
                disabled={saving || !draft.trim()}
                onClick={() => void save()}
              >
                {saving && <Loader2 className="animate-spin" />}
                {t("trx.transcript.save")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="rounded-full"
                onClick={() => {
                  setDraft(seg.text);
                  setEditing(false);
                }}
              >
                {t("trx.transcript.cancel")}
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-sm leading-relaxed" lang={seg.language ?? undefined}>
            <Highlight text={seg.text} q={q} />
          </p>
        )}
        {(seg.original_text || low) && !editing && (
          <p className="flex flex-wrap gap-1.5 text-[11px]">
            {seg.original_text && (
              <span
                className="rounded-full bg-[#eef2f7] px-2 text-[#3d4a5c] dark:bg-white/10 dark:text-white/70"
                title={t("trx.transcript.original", { text: seg.original_text })}
              >
                {t("trx.transcript.edited")}
              </span>
            )}
            {low && (
              <span
                className="rounded-full bg-[#fff1dc] px-2 text-[#7a4a10]"
                title={t("trx.transcript.confidence", { pct: Math.round((seg.confidence ?? 0) * 100) })}
              >
                {t("trx.transcript.lowConf")}
              </span>
            )}
          </p>
        )}
      </div>
      {!editing && (
        <div className="flex shrink-0 items-start gap-1 opacity-100 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
          {extra}
          <Button
            size="icon-sm"
            variant="ghost"
            className="rounded-full"
            aria-label={t("trx.transcript.edit")}
            onClick={() => {
              setDraft(seg.text);
              setEditing(true);
            }}
          >
            <Pencil />
          </Button>
        </div>
      )}
    </li>
  );
}

export function activeSegmentId(segments: Segment[], now: number): string | null {
  for (const s of segments) if (now >= s.start_time && now < Math.max(s.end_time, s.start_time + 0.3)) return s.id;
  return null;
}

/** Verifikasi manusia: Whisper tidak 100% akurat, jadi admin memeriksa, mengoreksi, lalu menandai. */
function VerifyBar({
  jobId,
  result,
  onResult,
}: {
  jobId: string;
  result: TranscriptResult;
  onResult?: (r: TranscriptResult) => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const edited = result.segments.filter((s) => s.original_text).length;

  async function toggle(verified: boolean) {
    setBusy(true);
    try {
      const r = await api(`/media/transcriptions/${jobId}/verify`, resultSchema, {
        method: "POST",
        body: { verified },
      });
      onResult?.(r);
      if (verified) toast.success(t(r.copied_to_media === false ? "trx.transcript.verifiedKept" : "trx.transcript.verifiedToast"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tNow("trx.loadFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-2 rounded-2xl border p-3 text-xs",
        result.verified ? "border-emerald-300 bg-emerald-50/70 dark:bg-emerald-500/10" : "border-amber-300 bg-amber-50/70 dark:bg-amber-500/10",
      )}
      data-testid="trx-verify"
    >
      {result.verified ? (
        <span className="flex items-center gap-1 font-medium text-emerald-800 dark:text-emerald-300">
          <BadgeCheck className="size-4" /> {t("trx.transcript.verified")}
          {result.verified_at ? ` · ${new Date(result.verified_at).toLocaleString()}` : ""}
        </span>
      ) : (
        <span className="text-amber-900 dark:text-amber-200">{t("trx.transcript.reviewHint", { n: edited })}</span>
      )}
      <Button
        size="sm"
        variant={result.verified ? "ghost" : "default"}
        className="ml-auto rounded-full"
        disabled={busy}
        onClick={() => void toggle(!result.verified)}
      >
        {busy ? <Loader2 className="animate-spin" /> : <BadgeCheck />}
        {result.verified ? t("trx.transcript.unverify") : t("trx.transcript.verify")}
      </Button>
    </div>
  );
}

/** C. Transcript Viewer: seluruh transkrip, timestamp, cari, edit, ekspor. */
export function TranscriptViewer({
  job,
  result,
  now,
  onSeek,
  onSegment,
  onResult,
}: {
  job: TranscriptionJob | null;
  result: TranscriptResult | null;
  now: number;
  onSeek: (t: number) => void;
  onSegment: (s: Segment) => void;
  onResult?: (r: TranscriptResult) => void;
}) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const [follow, setFollow] = useState(false);
  const listRef = useRef<HTMLOListElement>(null);
  const segments = useMemo(() => result?.segments ?? [], [result]);
  const visible = useMemo(() => {
    const k = q.trim().toLowerCase();
    return k ? segments.filter((s) => s.text.toLowerCase().includes(k)) : segments;
  }, [segments, q]);
  const activeId = activeSegmentId(segments, now);

  useEffect(() => {
    if (!follow || !activeId) return;
    listRef.current
      ?.querySelector(`[data-segment-id="${activeId}"]`)
      ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [follow, activeId]);

  if (!job || !result) {
    return (
      <p className="text-muted-foreground rounded-2xl border border-dashed border-[#f1d6cb] p-6 text-center text-sm" data-testid="trx-transcript-empty">
        {t("trx.transcript.empty")}
      </p>
    );
  }
  const meta = result.processing_metadata as { duration?: number };
  return (
    <section className="space-y-3" role="tabpanel" data-testid="trx-transcript">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("trx.transcript.search")}
            aria-label={t("trx.transcript.search")}
            className="rounded-full bg-white/90 pl-9 dark:bg-white/5"
            data-testid="trx-search"
          />
        </div>
        <ExportMenu jobId={job.id} />
      </div>
      <VerifyBar jobId={job.id} result={result} onResult={onResult} />
      <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span>{t("trx.transcript.segments", { n: segments.length })}</span>
        {meta.duration ? <span>{stamp(meta.duration)}</span> : null}
        <span>{t(`trx.status.detectedLang.${result.language}` as I18nKey)}</span>
        <span>Whisper {job.model_name}</span>
        {q && <span>{t("trx.transcript.matches", { n: visible.length })}</span>}
        <label className="ml-auto flex items-center gap-1.5">
          <input type="checkbox" className="accent-[#bd252d]" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
          {t("trx.transcript.follow")}
        </label>
      </div>
      {visible.length === 0 ? (
        <p className="text-muted-foreground p-4 text-center text-sm">{t("trx.transcript.noMatch")}</p>
      ) : (
        <ol
          ref={listRef}
          className="max-h-[560px] space-y-0.5 overflow-y-auto rounded-2xl border border-[#f1d6cb] bg-white/85 p-2 dark:border-white/10 dark:bg-white/5"
        >
          {visible.map((s) => (
            <SegmentRow
              key={s.id}
              seg={s}
              jobId={job.id}
              active={s.id === activeId}
              q={q.trim()}
              onSeek={onSeek}
              onSaved={onSegment}
            />
          ))}
        </ol>
      )}
    </section>
  );
}
