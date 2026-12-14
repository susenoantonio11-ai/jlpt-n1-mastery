"use client";

/**
 * Pemutar urutan coretan (筆順) dari data KanjiVG (CC BY-SA 3.0).
 * Data per kanji ada di /public/kanjivg/<hex>.json dan baru diambil saat komponen terlihat.
 * Animasi otomatis hanya untuk data yang jumlah coretannya cocok dengan KANJIDIC2 (ok=true).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { Eye, Hash, Pause, PenLine, Play, RotateCcw, SkipBack, SkipForward } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";

type StrokeData = { c: string; n: number; ref: number | null; ok: boolean; d: string[]; l: number[][] };
type Pt = { x: number; y: number };

const SPEEDS = [{ v: 1 }, { v: 0.5 }, { v: 0.25 }] as const;
const STROKE_MS = 650;
const GAP_MS = 220;
const VB = 109;

export const strokeFile = (ch: string) => `/kanjivg/${(ch.codePointAt(0) ?? 0).toString(16).padStart(5, "0")}.json`;

function useStrokeData(ch: string, enabled: boolean) {
  const [state, setState] = useState<{ ch: string; data: StrokeData | null; missing: boolean } | null>(null);
  useEffect(() => {
    if (!enabled || !ch) return;
    let alive = true;
    fetch(strokeFile(ch))
      .then((r) => (r.ok ? r.json() : null))
      .then((j: StrokeData | null) => alive && setState({ ch, data: j, missing: !j }))
      .catch(() => alive && setState({ ch, data: null, missing: true }));
    return () => {
      alive = false;
    };
  }, [ch, enabled]);
  return state?.ch === ch ? state : null;
}

function useInView<T extends Element>() {
  const ref = useRef<T | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    if (typeof IntersectionObserver === "undefined") {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSeen(true);
      return;
    }
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return [ref, seen] as const;
}

const reduceMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export function StrokeOrder({ char }: { char: string }) {
  const { t: tx } = useI18n();
  const [boxRef, seen] = useInView<HTMLDivElement>();
  const res = useStrokeData(char, seen);
  const data = res?.data ?? null;
  const [forceShow, setForceShow] = useState(false);
  const [mode, setMode] = useState<"watch" | "practice">("watch");

  return (
    <div ref={boxRef} data-testid="vk-stroke-order" className="@container">
      {!res ? (
        <div className="bg-muted/40 mx-auto aspect-square w-full max-w-[280px] animate-pulse rounded-2xl" />
      ) : !data ? (
        <p className="text-muted-foreground text-sm" data-testid="vk-stroke-missing">
          {tx("cards2.data_urutan_coretan_untuk")}{char}{tx("cards2.belum_tersedia_di_kanjivg")}
        </p>
      ) : !data.ok && !forceShow ? (
        <div className="space-y-3 text-sm" data-testid="vk-stroke-unverified">
          <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            {tx("cards3.jumlah_coretan_di_kanjivg")}{data.n}{tx("cards3.berbeda_dengan_kanjidic2")}{data.ref ?? "?"}{tx("cards3.biasanya_karena_variasi_bentuk_misalnya")}
          </p>
          <Button variant="outline" size="sm" onClick={() => setForceShow(true)}>
            <Eye className="size-4" /> Tetap lihat bentuk KanjiVG ({data.n} {tx("cards2.coretan")}
          </Button>
        </div>
      ) : (
        <>
          <div className="mb-3 inline-flex rounded-full border bg-white/70 p-1 text-sm dark:bg-white/5" role="tablist">
            {(["watch", "practice"] as const).map((m) => (
              <button
                key={m}
                role="tab"
                aria-selected={mode === m}
                data-testid={`vk-stroke-mode-${m}`}
                onClick={() => setMode(m)}
                className={cn(
                  "rounded-full px-3 py-1 font-medium transition",
                  mode === m ? "vk-red text-white shadow" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {m === "watch" ? tx("cards2.lihat_animasi") : tx("cards2.latihan_menulis")}
              </button>
            ))}
          </div>
          {mode === "watch" ? <Player data={data} /> : <Practice data={data} />}
          {!data.ok && (
            <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
              {tx("cards2.bentuk_kanjivg_belum_cocok_dengan")}
            </p>
          )}
        </>
      )}
      <p className="text-muted-foreground mt-3 text-[11px]">
        {tx("cards2.data_coretan")}{" "}
        <a href="https://kanjivg.tagaini.net" target="_blank" rel="noreferrer" className="underline">
          KanjiVG
        </a>{" "}
        © Ulrich Apel, CC BY-SA 3.0.
      </p>
    </div>
  );
}

function Grid() {
  return (
    <g stroke="currentColor" strokeWidth={0.4} strokeDasharray="2 2" className="text-[#e7b8bd] dark:text-white/15">
      <line x1={VB / 2} y1={0} x2={VB / 2} y2={VB} />
      <line x1={0} y1={VB / 2} x2={VB} y2={VB / 2} />
    </g>
  );
}

/* ---------- mode lihat animasi ---------- */

function Player({ data }: { data: StrokeData }) {
  const { t: tx } = useI18n();
  const total = data.d.length;
  // step = jumlah coretan selesai, prog = progres coretan berikutnya (0..1)
  const [step, setStep] = useState(0);
  const [prog, setProg] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [numbers, setNumbers] = useState(true);
  const raf = useRef<number | null>(null);
  const pos = useRef({ step: 0, prog: 0, gap: 0 });

  const stop = useCallback(() => {
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = null;
  }, []);

  useEffect(() => {
    if (!playing) return stop;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      const p = pos.current;
      if (p.gap > 0) {
        p.gap = Math.max(0, p.gap - dt * speed);
      } else {
        p.prog += (dt * speed) / STROKE_MS;
        if (p.prog >= 1) {
          p.step += 1;
          p.prog = 0;
          p.gap = GAP_MS;
        }
      }
      setStep(p.step);
      setProg(p.prog);
      if (p.step >= total) {
        setPlaying(false);
        return;
      }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return stop;
  }, [playing, speed, total, stop]);

  // autoplay sekali saat data muncul (kecuali reduced motion)
  useEffect(() => {
    if (!reduceMotion()) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setPlaying(true);
    }
  }, [data.c]);

  const jump = (s: number) => {
    setPlaying(false);
    const v = Math.max(0, Math.min(total, s));
    pos.current = { step: v, prog: 0, gap: 0 };
    setStep(v);
    setProg(0);
  };
  const toggle = () => {
    if (playing) return setPlaying(false);
    if (pos.current.step >= total) pos.current = { step: 0, prog: 0, gap: 0 };
    setPlaying(true);
  };
  const replay = () => {
    pos.current = { step: 0, prog: 0, gap: 0 };
    setStep(0);
    setProg(0);
    setPlaying(true);
  };

  const shown = Math.min(total, step + (prog > 0 ? 1 : 0));
  const pct = Math.round(((step + prog) / total) * 100);

  return (
    <div className="flex flex-col items-center gap-3 @lg:flex-row @lg:items-start @lg:gap-5">
      <svg
        viewBox={`0 0 ${VB} ${VB}`}
        className="aspect-square w-full max-w-[280px] shrink-0 rounded-2xl border bg-[#fffdf9] dark:bg-white/5"
        role="img"
        aria-label={tx("cards2.urutan_coretan_c_total_coretan", { c: data.c, total })}
        data-testid="vk-stroke-svg"
      >
        <Grid />
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          {data.d.map((d, i) => (
            <path key={`g${i}`} d={d} stroke="currentColor" strokeWidth={3} className="text-black/10 dark:text-white/10" />
          ))}
          {data.d.map((d, i) => {
            if (i > step) return null;
            const partial = i === step;
            if (partial && prog <= 0) return null;
            return (
              <path
                key={`s${i}`}
                d={d}
                pathLength={1}
                strokeDasharray={partial ? "1 1" : undefined}
                strokeDashoffset={partial ? 1 - prog : undefined}
                stroke={partial || i === step - 1 ? "#c62835" : "currentColor"}
                strokeWidth={3.4}
                className="text-[#25334a] dark:text-white"
                data-testid="vk-stroke-drawn"
              />
            );
          })}
        </g>
        {numbers &&
          data.l.slice(0, shown).map(([x, y], i) => (
            <text key={i} x={x} y={y} fontSize={7} className="fill-[#c62835] font-sans" fontWeight={700}>
              {i + 1}
            </text>
          ))}
      </svg>

      <div className="w-full max-w-sm space-y-3">
        <div className="flex items-baseline justify-between">
          <span className="text-sm font-semibold" data-testid="vk-stroke-counter" aria-live="polite">
            {tx("cards2.coretan2")} {shown} / {total}
          </span>
          <span className="text-muted-foreground text-xs">{pct}%</span>
        </div>
        <div className="bg-muted h-2 overflow-hidden rounded-full" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="vk-red h-full rounded-full" style={{ width: `${pct}%` }} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={toggle} data-testid="vk-stroke-play" className="vk-red text-white">
            {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
            {playing ? tx("cards2.jeda") : tx("cards2.putar")}
          </Button>
          <Button size="sm" variant="outline" onClick={replay} data-testid="vk-stroke-replay">
            <RotateCcw className="size-4" /> {tx("cards2.ulang")}
          </Button>
          <Button size="sm" variant="outline" onClick={() => jump(step - (prog > 0 ? 0 : 1))} aria-label={tx("cards2.coretan_sebelumnya")} data-testid="vk-stroke-prev">
            <SkipBack className="size-4" />
          </Button>
          <Button size="sm" variant="outline" onClick={() => jump(step + 1)} aria-label={tx("cards2.coretan_berikutnya")} data-testid="vk-stroke-next">
            <SkipForward className="size-4" />
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">{tx("cards2.kecepatan")}</span>
          {SPEEDS.map((s) => (
            <button
              key={s.v}
              onClick={() => setSpeed(s.v)}
              aria-pressed={speed === s.v}
              data-testid={`vk-stroke-speed-${s.v}`}
              className={cn(
                "rounded-full border px-2.5 py-0.5 text-xs",
                speed === s.v ? "border-[#c62835] bg-[#c62835]/10 font-semibold text-[#a3172a]" : "text-muted-foreground",
              )}
            >
              {tx(`cards2.speed.${s.v}` as I18nKey)}
            </button>
          ))}
        </div>
        <label className="text-muted-foreground flex items-center gap-2 text-sm">
          <input type="checkbox" checked={numbers} onChange={(e) => setNumbers(e.target.checked)} className="accent-[#c62835]" />
          <Hash className="size-3.5" /> {tx("cards2.tampilkan_nomor_coretan")}
        </label>
      </div>
    </div>
  );
}

/* ---------- mode latihan menulis ---------- */

const TOL = 16; // toleransi titik awal/akhir dalam satuan viewBox 109

function Practice({ data }: { data: StrokeData }) {
  const { t: tx } = useI18n();
  const total = data.d.length;
  const [done, setDone] = useState(0);
  const [mistakes, setMistakes] = useState(0);
  const [hint, setHint] = useState(false);
  const [guide, setGuide] = useState(true);
  const [line, setLine] = useState<Pt[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const refPaths = useRef<(SVGPathElement | null)[]>([]);
  const drawing = useRef(false);
  const wrongStreak = useRef(0);

  const reset = () => {
    setDone(0);
    setMistakes(0);
    setHint(false);
    setLine([]);
    setFeedback(null);
    wrongStreak.current = 0;
  };

  const toPt = (e: ReactPointerEvent<SVGSVGElement>): Pt => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * VB, y: ((e.clientY - r.top) / r.height) * VB };
  };

  function check(pts: Pt[]) {
    const el = refPaths.current[done];
    if (!el || pts.length < 2) return;
    const len = el.getTotalLength();
    const a = el.getPointAtLength(0);
    const b = el.getPointAtLength(len);
    const s = pts[0];
    const e = pts[pts.length - 1];
    const dist = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y);
    const drawnLen = pts.slice(1).reduce((acc, p, i) => acc + dist(p, pts[i]), 0);
    const tol = Math.max(TOL, len * 0.3);
    const ok = dist(s, a) <= tol && dist(e, b) <= tol && drawnLen >= len * 0.4;
    if (ok) {
      wrongStreak.current = 0;
      setHint(false);
      setDone((d) => d + 1);
      setFeedback(done + 1 >= total ? "selesai" : "benar");
    } else {
      wrongStreak.current += 1;
      setMistakes((m) => m + 1);
      setFeedback(dist(s, b) <= tol && dist(e, a) <= tol ? "arah" : "salah");
      if (wrongStreak.current >= 2) setHint(true);
    }
  }

  const finished = done >= total;

  return (
    <div className="flex flex-col items-center gap-3 @lg:flex-row @lg:items-start @lg:gap-5">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VB} ${VB}`}
        className="aspect-square w-full max-w-[280px] shrink-0 touch-none rounded-2xl border bg-[#fffdf9] select-none dark:bg-white/5"
        data-testid="vk-practice-svg"
        onPointerDown={(e) => {
          if (finished) return;
          (e.target as Element).setPointerCapture?.(e.pointerId);
          drawing.current = true;
          setLine([toPt(e)]);
        }}
        onPointerMove={(e) => drawing.current && setLine((l) => [...l, toPt(e)])}
        onPointerUp={() => {
          if (!drawing.current) return;
          drawing.current = false;
          check(line);
          setLine([]);
        }}
        onPointerCancel={() => {
          drawing.current = false;
          setLine([]);
        }}
      >
        <Grid />
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          {data.d.map((d, i) => (
            <path
              key={`r${i}`}
              ref={(el) => {
                refPaths.current[i] = el;
              }}
              d={d}
              stroke="currentColor"
              strokeWidth={3}
              className={guide ? "text-black/10 dark:text-white/10" : "text-transparent"}
            />
          ))}
          {data.d.slice(0, done).map((d, i) => (
            <path key={`d${i}`} d={d} stroke="currentColor" strokeWidth={3.4} className="text-[#25334a] dark:text-white" />
          ))}
          {hint && !finished && (
            <path d={data.d[done]} stroke="#c62835" strokeWidth={3.4} strokeDasharray="3 3" className="animate-pulse" data-testid="vk-practice-hint" />
          )}
          {line.length > 1 && (
            <polyline points={line.map((p) => `${p.x},${p.y}`).join(" ")} stroke="#c62835" strokeWidth={3.4} />
          )}
        </g>
      </svg>
      <div className="w-full max-w-sm space-y-3 text-sm">
        <p className="font-semibold" data-testid="vk-practice-counter">
          {finished ? tx("cards2.selesai") : tx("cards2.tulis_coretan_ke_n_dari", { n: done + 1, total })}
        </p>
        <p className="text-muted-foreground">
          {tx("cards2.tarik_garis_dengan_jari_atau")}
        </p>
        {feedback && (
          <p
            data-testid="vk-practice-feedback"
            className={cn(
              "rounded-xl px-3 py-2 font-medium",
              feedback === "benar" || feedback === "selesai"
                ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
                : "bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200",
            )}
          >
            {feedback === "benar" && tx("cards2.benar_lanjut_ke_coretan_berikutnya")}
            {feedback === "selesai" && tx("cards2.kanji_selesai_dengan_mistakes_kesalahan", { mistakes })}
            {feedback === "arah" && tx("cards2.arahnya_terbalik_coba_mulai_dari")}
            {feedback === "salah" && tx("cards2.belum_tepat_perhatikan_posisi_awal")}
          </p>
        )}
        <p className="text-muted-foreground" data-testid="vk-practice-mistakes">
          {tx("cards2.kesalahan")} {mistakes}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setHint(true)} disabled={finished}>
            <PenLine className="size-4" /> {tx("cards2.petunjuk")}
          </Button>
          <Button size="sm" variant="outline" onClick={reset} data-testid="vk-practice-reset">
            <RotateCcw className="size-4" /> {tx("cards2.mulai_lagi")}
          </Button>
        </div>
        <label className="text-muted-foreground flex items-center gap-2">
          <input type="checkbox" checked={guide} onChange={(e) => setGuide(e.target.checked)} className="accent-[#c62835]" />
          {tx("cards2.tampilkan_bayangan_kanji")}
        </label>
      </div>
    </div>
  );
}
