"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { toast } from "sonner";
import { AlignLeft, Film, ListTree, Music } from "lucide-react";
import { api } from "@/lib/api";
import { mediaUrl, type MediaAsset } from "@/lib/media-schemas";
import {
  ACTIVE_STATUSES,
  jobSchema,
  resultSchema,
  topicsSchema,
  type Topic,
  type TranscriptionJob,
  type TranscriptResult,
} from "@/lib/transcription-schemas";
import { cn } from "@/lib/utils";
import { tNow, useI18n } from "@/lib/i18n/auth-i18n";
import { AudioPlayer } from "../audio-player";
import { TranscriptionSettings, ProcessingStatus } from "./transcription-status";
import { TranscriptViewer } from "./transcript-viewer";
import { TopicViewer } from "./topic-viewer";

type Tab = "media" | "transcript" | "topics";
const POLL_MS = 3000;

/**
 * Detail file audio/video di Media Library dengan tiga tab: Media, Transkrip, Topik.
 * Pemutar selalu tampil di atas tab, sehingga klik timestamp di tab mana pun langsung memutar posisi itu.
 */
export function TranscriptionPanel({
  asset,
  audioRef,
  mediaTab,
}: {
  asset: MediaAsset;
  audioRef: RefObject<HTMLAudioElement | null>;
  mediaTab?: ReactNode;
}) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [tab, setTab] = useState<Tab>("media");
  const [job, setJob] = useState<TranscriptionJob | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [result, setResult] = useState<TranscriptResult | null>(null);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [now, setNow] = useState(0);

  const player = useCallback(
    (): HTMLMediaElement | null => (asset.kind === "video" ? videoRef.current : audioRef.current),
    [asset.kind, audioRef],
  );

  const seek = useCallback(
    (sec: number) => {
      const el = player();
      if (!el) return;
      el.currentTime = Math.max(0, sec);
      void el.play().catch(() => undefined);
    },
    [player],
  );

  const loadResult = useCallback(async (j: TranscriptionJob) => {
    if (j.status !== "completed") {
      setResult(null);
      setTopics([]);
      return;
    }
    try {
      const [r, tp] = await Promise.all([
        api(`/media/transcriptions/${j.id}/result`, resultSchema),
        api(`/media/transcriptions/${j.id}/topics`, topicsSchema),
      ]);
      setResult(r);
      setTopics(tp.topics);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tNow("trx.loadFailed"));
    }
  }, []);

  // job terakhir untuk media ini
  useEffect(() => {
    let alive = true;
    api(`/media/transcriptions?media_id=${asset.id}`, jobSchema.array())
      .then(async (jobs) => {
        if (!alive) return;
        const j = jobs[0] ?? null;
        setJob(j);
        if (j) await loadResult(j);
      })
      .catch(() => undefined)
      .finally(() => alive && setLoaded(true));
    return () => {
      alive = false;
    };
  }, [asset.id, loadResult]);

  // polling selama job aktif
  const active = job ? ACTIVE_STATUSES.includes(job.status) : false;
  useEffect(() => {
    if (!job || !active) return;
    const id = window.setInterval(async () => {
      try {
        const j = await api(`/media/transcriptions/${job.id}`, jobSchema);
        setJob(j);
        if (j.status === "completed") await loadResult(j);
      } catch {
        /* coba lagi pada interval berikutnya */
      }
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [job, active, loadResult]);

  // posisi pemutaran untuk menyorot segmen aktif
  useEffect(() => {
    const el = player();
    if (!el) return;
    const on = () => setNow(el.currentTime);
    el.addEventListener("timeupdate", on);
    el.addEventListener("seeked", on);
    return () => {
      el.removeEventListener("timeupdate", on);
      el.removeEventListener("seeked", on);
    };
  }, [player, asset.id, loaded]);

  const tabs: { key: Tab; icon: typeof AlignLeft; badge?: number }[] = [
    { key: "media", icon: asset.kind === "video" ? Film : Music },
    { key: "transcript", icon: AlignLeft, badge: result?.segments.length },
    { key: "topics", icon: ListTree, badge: topics.length || undefined },
  ];

  return (
    <div className="space-y-3" data-testid="transcription-panel">
      {asset.kind === "video" ? (
        <video
          ref={videoRef}
          controls
          preload="metadata"
          src={mediaUrl(asset.id)}
          className="max-h-[360px] w-full rounded-xl bg-black"
          data-testid="video-player"
        />
      ) : (
        <AudioPlayer assetId={asset.id} audioRef={audioRef} />
      )}

      <div role="tablist" aria-label={t("trx.tabs.media")} className="flex flex-wrap gap-2">
        {tabs.map((x) => (
          <button
            key={x.key}
            type="button"
            role="tab"
            aria-selected={tab === x.key}
            data-testid={`trx-tab-${x.key}`}
            onClick={() => setTab(x.key)}
            className={cn(
              "flex h-9 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition",
              tab === x.key
                ? "vk-red border-transparent text-white"
                : "border-[#f1d6cb] bg-white/80 text-[#5a3a40] hover:bg-white dark:border-white/10 dark:bg-white/5 dark:text-white/80",
            )}
          >
            <x.icon className="size-4" />
            {t(`trx.tabs.${x.key}`)}
            {x.badge ? (
              <span
                className={cn(
                  "rounded-full px-1.5 text-xs",
                  tab === x.key
                    ? "bg-white/25"
                    : "bg-[#fbe9e4] text-[#a3172a] dark:bg-white/10 dark:text-[#ffb3b9]",
                )}
              >
                {x.badge}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {tab === "media" && (
        <div className="space-y-3" role="tabpanel">
          <div className="grid gap-3 lg:grid-cols-2">
            <TranscriptionSettings
              mediaId={asset.id}
              job={job}
              busy={active}
              onQueued={(j) => {
                setJob(j);
                setResult(null);
                setTopics([]);
              }}
            />
            <ProcessingStatus
              job={job}
              loaded={loaded}
              onChange={(j) => {
                setJob(j);
              }}
            />
          </div>
          {mediaTab}
        </div>
      )}
      {tab === "transcript" && (
        <TranscriptViewer
          job={job}
          result={result}
          now={now}
          onSeek={seek}
          onSegment={(s) =>
            setResult((r) =>
              r
                ? {
                    ...r,
                    verified: false,
                    verified_at: null,
                    segments: r.segments.map((x) => (x.id === s.id ? { ...x, ...s } : x)),
                  }
                : r,
            )
          }
          onResult={setResult}
        />
      )}
      {tab === "topics" && (
        <TopicViewer
          job={job}
          result={result}
          topics={topics}
          now={now}
          onSeek={seek}
          onTopics={setTopics}
          onSegment={(s) =>
            setResult((r) =>
              r ? { ...r, segments: r.segments.map((x) => (x.id === s.id ? { ...x, ...s } : x)) } : r,
            )
          }
        />
      )}
    </div>
  );
}
