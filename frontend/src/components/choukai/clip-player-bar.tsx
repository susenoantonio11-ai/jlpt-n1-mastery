"use client";

import { useState, type RefObject } from "react";
import { Music2, Pause, Play, RotateCcw, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { clock } from "@/lib/choukai-schemas";
import { mediaUrl } from "@/lib/media-schemas";
import { useI18n } from "@/lib/i18n/auth-i18n";
import type { useClipPlayer } from "./use-clip-player";

const RATES = [0.75, 1, 1.25];

/**
 * Pemutar klip soal: satu elemen <audio> berisi file ASLI yang utuh, kontrol dibatasi ke klip aktif.
 * Di Exam Mode `allowSeek` dan `rates` dimatikan supaya seperti ujian sungguhan.
 */
export function ClipPlayerBar({
  audioRef,
  mediaId,
  label,
  player,
  allowSeek = true,
  rates = true,
}: {
  audioRef: RefObject<HTMLAudioElement | null>;
  mediaId: string;
  label: string;
  player: ReturnType<typeof useClipPlayer>;
  allowSeek?: boolean;
  rates?: boolean;
}) {
  const { t } = useI18n();
  const [rate, setRate] = useState(1);
  const [volume, setVolume] = useState(1);
  const [failed, setFailed] = useState(false);
  const pct = player.duration ? (player.elapsed / player.duration) * 100 : 0;

  return (
    <div className="bg-card flex flex-wrap items-center gap-3 rounded-2xl border p-3 shadow-sm sm:gap-4 sm:p-4">
      <audio ref={audioRef} preload="metadata" src={mediaUrl(mediaId)} onError={() => setFailed(true)} {...player.bind} />
      <Button
        type="button"
        size="icon"
        className="size-12 shrink-0 rounded-full shadow"
        aria-label={player.playing ? t("choukai.pause") : t("choukai.play")}
        disabled={failed || !player.duration}
        onClick={() => (player.playing ? player.pause() : player.play())}
        data-testid="clip-play"
      >
        {player.playing ? <Pause className="size-5" /> : <Play className="size-5" />}
      </Button>
      <div className="min-w-0 flex-1 basis-56">
        <p className="flex items-center gap-1.5 truncate text-sm font-medium">
          <Music2 className="text-primary size-4 shrink-0" /> {label}
        </p>
        <div className="mt-1.5 flex items-center gap-3">
          <span className="text-muted-foreground w-24 shrink-0 text-xs tabular-nums">
            {clock(player.elapsed)} / {clock(player.duration)}
          </span>
          <input
            type="range"
            min={0}
            max={player.duration || 0}
            step={0.1}
            value={player.elapsed}
            disabled={!allowSeek || !player.duration}
            onChange={(e) => player.seek((player.time - player.elapsed) + Number(e.target.value))}
            className="accent-primary h-1.5 w-full cursor-pointer disabled:cursor-default"
            style={{ background: `linear-gradient(to right, var(--primary) ${pct}%, var(--muted) ${pct}%)` }}
            aria-label={t("choukai.position")}
          />
        </div>
        {failed && <p className="text-destructive mt-1 text-xs">{t("choukai.audioFailed")}</p>}
      </div>
      <div className="flex items-center gap-2">
        {allowSeek && (
          <Button type="button" size="sm" variant="ghost" onClick={() => player.play(true)} aria-label={t("choukai.replay")}>
            <RotateCcw className="size-4" />
          </Button>
        )}
        {rates &&
          RATES.map((r) => (
            <Button
              key={r}
              type="button"
              size="sm"
              variant={rate === r ? "secondary" : "ghost"}
              onClick={() => {
                setRate(r);
                if (audioRef.current) audioRef.current.playbackRate = r;
              }}
            >
              {r}x
            </Button>
          ))}
        <Volume2 className="text-muted-foreground size-4" aria-hidden />
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={volume}
          onChange={(e) => {
            const v = Number(e.target.value);
            setVolume(v);
            if (audioRef.current) audioRef.current.volume = v;
          }}
          className="accent-primary w-20"
          aria-label={t("choukai.volume")}
        />
      </div>
    </div>
  );
}
