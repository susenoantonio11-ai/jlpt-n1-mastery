"use client";

import { useCallback, useEffect, useRef, useState, type RefObject, type SyntheticEvent } from "react";

export type Clip = { start: number; end: number } | null;

/**
 * Memutar satu klip virtual [start, end) dari audio asli yang utuh: lompat ke start, berhenti di end.
 * Handler event dipasang sekali lewat props <audio> (klip aktif dibaca lewat ref), jadi tidak ada listener
 * yang terpasang berulang ketika soal berganti.
 */
export function useClipPlayer(audioRef: RefObject<HTMLAudioElement | null>, clip: Clip, onClipEnd?: () => void) {
  const clipRef = useRef<Clip>(clip);
  const endRef = useRef(onClipEnd);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    clipRef.current = clip;
  }, [clip]);
  useEffect(() => {
    endRef.current = onClipEnd;
  }, [onClipEnd]);

  // Handler dipasang lewat props <audio> (bind), jadi tetap terpasang walau elemen baru muncul setelah data dimuat
  const onTimeUpdate = useCallback((e: SyntheticEvent<HTMLAudioElement>) => {
    const el = e.currentTarget;
    const c = clipRef.current;
    setTime(el.currentTime);
    if (c && !el.paused && el.currentTime >= c.end - 0.05) {
      el.pause();
      el.currentTime = c.end;
      endRef.current?.();
    }
  }, []);
  const onPlay = useCallback(() => setPlaying(true), []);
  const onPause = useCallback(() => setPlaying(false), []);
  const onSeeked = useCallback((e: SyntheticEvent<HTMLAudioElement>) => setTime(e.currentTarget.currentTime), []);

  const seek = useCallback(
    (t: number) => {
      const el = audioRef.current;
      const c = clipRef.current;
      if (!el) return;
      el.currentTime = c ? Math.min(Math.max(t, c.start), c.end - 0.1) : t;
      setTime(el.currentTime);
    },
    [audioRef],
  );

  const play = useCallback(
    async (fromStart = false) => {
      const el = audioRef.current;
      const c = clipRef.current;
      if (!el || !c) return;
      if (fromStart || el.currentTime < c.start - 0.25 || el.currentTime >= c.end - 0.1) el.currentTime = c.start;
      try {
        await el.play();
      } catch {
        /* autoplay ditolak browser: user menekan play sendiri */
      }
    },
    [audioRef],
  );

  const pause = useCallback(() => audioRef.current?.pause(), [audioRef]);

  const elapsed = clip ? Math.min(Math.max(time - clip.start, 0), clip.end - clip.start) : 0;
  const duration = clip ? clip.end - clip.start : 0;
  return { time, elapsed, duration, playing, play, pause, seek, bind: { onTimeUpdate, onPlay, onPause, onSeeked } };
}
