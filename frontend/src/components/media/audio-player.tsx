"use client";

import { useRef, useState, type RefObject } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { mediaUrl } from "@/lib/media-schemas";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/auth-i18n";

const RATES = [0.75, 1, 1.25];

const fmtClock = (s: number) => {
  const v = Math.max(0, Math.floor(s));
  const h = Math.floor(v / 3600);
  const m = Math.floor((v % 3600) / 60);
  const sec = String(v % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};

/** Pemutar audio choukai: kontrol bawaan browser, mundur 5 detik, dan kecepatan putar untuk latihan. */
export function AudioPlayer({
  assetId,
  title,
  className,
  audioRef,
  clip,
}: {
  assetId: string;
  /** Rentang soal (detik) di audio master: mulai dari start, berhenti di end. */
  clip?: { start: number; end: number } | null;
  title?: string;
  className?: string;
  /** Ref dari luar, dipakai transkrip live untuk membaca posisi dan melompat ke segmen. */
  audioRef?: RefObject<HTMLAudioElement | null>;
}) {
  const { t: tx } = useI18n();
  const ownRef = useRef<HTMLAudioElement>(null);
  const ref = audioRef ?? ownRef;
  const [rate, setRate] = useState(1);
  const [failed, setFailed] = useState(false);

  return (
    <div
      className={cn("bg-muted/40 space-y-2 rounded-md border p-2", className)}
      data-testid="audio-player"
    >
      {title && <p className="truncate text-xs font-medium">{title}</p>}
      {clip && (
        <p className="text-muted-foreground text-xs" data-testid="audio-clip-range">
          {tx("media.clipRange", { start: fmtClock(clip.start), end: fmtClock(clip.end) })}
        </p>
      )}
      {failed ? (
        <p className="text-destructive text-xs">
          {tx("media.audio_tidak_bisa_diputar_file")}
        </p>
      ) : (
        <audio
          ref={ref}
          controls
          preload="metadata"
          src={mediaUrl(assetId)}
          className="w-full"
          onError={() => setFailed(true)}
          onLoadedMetadata={(e) => {
            if (clip) e.currentTarget.currentTime = clip.start;
          }}
          onPlay={(e) => {
            const el = e.currentTarget;
            if (clip && (el.currentTime < clip.start - 0.25 || el.currentTime >= clip.end - 0.05))
              el.currentTime = clip.start;
          }}
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            if (clip && !el.paused && el.currentTime >= clip.end) el.pause();
          }}
        />
      )}
      <div className="flex flex-wrap items-center gap-1">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            if (ref.current)
              ref.current.currentTime = Math.max(
                clip?.start ?? 0,
                ref.current.currentTime - 5,
              );
          }}
        >
          <RotateCcw /> {tx("media.5_dtk")}
        </Button>
        {RATES.map((r) => (
          <Button
            key={r}
            type="button"
            size="sm"
            variant={rate === r ? "secondary" : "ghost"}
            onClick={() => {
              setRate(r);
              if (ref.current) ref.current.playbackRate = r;
            }}
          >
            {r}x
          </Button>
        ))}
      </div>
    </div>
  );
}

export function MediaImage({
  assetId,
  alt,
  className,
}: {
  assetId: string;
  alt: string;
  className?: string;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- file privat lewat redirect bertanda tangan, bukan aset statis
    <img
      src={mediaUrl(assetId)}
      alt={alt}
      loading="lazy"
      className={cn(
        "max-h-96 rounded-md border bg-white object-contain",
        className,
      )}
    />
  );
}
