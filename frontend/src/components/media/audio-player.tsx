"use client";

import { useRef, useState, type RefObject } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { mediaUrl } from "@/lib/media-schemas";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/auth-i18n";

const RATES = [0.75, 1, 1.25];

/** Pemutar audio choukai: kontrol bawaan browser, mundur 5 detik, dan kecepatan putar untuk latihan. */
export function AudioPlayer({
  assetId,
  title,
  className,
  audioRef,
}: {
  assetId: string;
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
                0,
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
