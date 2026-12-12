import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

/**
 * Elemen visual halaman login/register bertema Jepang.
 * Semua posisi petal & partikel deterministik (tanpa Math.random) agar
 * markup server dan klien identik dan tidak ada hydration mismatch.
 */

const PETALS: { left: number; delay: number; dur: number; size: number; drift: number; mobile?: boolean }[] = [
  { left: 4, delay: 0, dur: 13, size: 14, drift: 60, mobile: true },
  { left: 12, delay: 4.5, dur: 16, size: 10, drift: -40 },
  { left: 21, delay: 2, dur: 14, size: 12, drift: 70, mobile: true },
  { left: 30, delay: 7, dur: 18, size: 9, drift: 30 },
  { left: 38, delay: 1, dur: 15, size: 13, drift: -60, mobile: true },
  { left: 47, delay: 9, dur: 17, size: 11, drift: 50 },
  { left: 55, delay: 3.5, dur: 14, size: 15, drift: -30, mobile: true },
  { left: 63, delay: 6, dur: 19, size: 9, drift: 80 },
  { left: 71, delay: 0.8, dur: 16, size: 12, drift: -50, mobile: true },
  { left: 79, delay: 8, dur: 15, size: 10, drift: 40 },
  { left: 87, delay: 5, dur: 17, size: 13, drift: -70, mobile: true },
  { left: 95, delay: 10.5, dur: 14, size: 9, drift: 30 },
];

const PARTICLES: { left: number; top: number; size: number; delay: number; dur: number }[] = [
  { left: 18, top: 30, size: 10, delay: 0, dur: 6 },
  { left: 33, top: 58, size: 7, delay: 1.5, dur: 7 },
  { left: 46, top: 22, size: 12, delay: 3, dur: 8 },
  { left: 58, top: 70, size: 8, delay: 0.7, dur: 6.5 },
  { left: 8, top: 64, size: 9, delay: 2.2, dur: 7.5 },
  { left: 52, top: 44, size: 6, delay: 4, dur: 6 },
];

/** Kelopak sakura yang jatuh. Dekoratif saja: aria-hidden + pointer-events none. */
export function SakuraPetals({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("pointer-events-none absolute inset-0 z-20 overflow-hidden", className)}>
      {PETALS.map((p, i) => (
        <span
          key={i}
          className={cn("auth-petal", !p.mobile && "hidden md:block")}
          style={
            {
              left: `${p.left}%`,
              width: p.size,
              height: p.size * 0.8,
              animationDuration: `${p.dur}s`,
              animationDelay: `-${p.delay}s`,
              "--drift": `${p.drift}px`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

/** Partikel cahaya lembut + cahaya lentera yang berdenyut pelan. */
export function SceneLights({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("pointer-events-none absolute inset-0", className)}>
      {/* Cahaya hangat di sekitar lentera kertas pada pemandangan (kiri atas) */}
      <div
        className="auth-glow absolute rounded-full"
        style={{
          left: "30%",
          top: "16%",
          width: "26%",
          aspectRatio: "1",
          background: "radial-gradient(circle, rgb(255 214 150 / 0.55) 0%, rgb(255 200 140 / 0) 65%)",
        }}
      />
      {PARTICLES.map((p, i) => (
        <span
          key={i}
          className="auth-particle"
          style={{
            left: `${p.left}%`,
            top: `${p.top}%`,
            width: p.size,
            height: p.size,
            animationDelay: `-${p.delay}s`,
            animationDuration: `${p.dur}s`,
          }}
        />
      ))}
    </div>
  );
}

/** Peribahasa 継続は力なり dengan terjemahan Indonesia dan Inggris (gaya slogan MANABI). */
export function Proverb({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <figure className={cn("text-white", className)}>
      <blockquote>
        <p
          lang="ja"
          className={cn(
            "auth-serif mb-[7px] font-bold tracking-[2px] drop-shadow-[0_2px_10px_rgb(25_27_39/0.45)]",
            compact ? "text-[29px]" : "text-[clamp(30px,3.5vw,46px)]",
          )}
          style={{ lineHeight: 1.3 }}
        >
          継続は力なり
        </p>
      </blockquote>
      <figcaption className="text-sm leading-[1.7] font-medium">
        <span className="block">Konsistensi adalah Kekuatan.</span>
        <span className="block opacity-85">Consistency is Power.</span>
      </figcaption>
    </figure>
  );
}
