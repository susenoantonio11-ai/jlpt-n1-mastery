import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

/**
 * Elemen visual halaman login/register bertema Jepang.
 * Semua posisi petal & partikel deterministik (tanpa Math.random) agar
 * markup server dan klien identik dan tidak ada hydration mismatch.
 */

/** Logo orisinal: matahari merah, gunung bersalju, dan satu bunga sakura. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 96 72" className={className} role="img" aria-label="Logo JLPT N1 Mastery">
      <circle cx="50" cy="30" r="24" fill="#C62835" />
      <path d="M8 66 L44 30 Q48 26 52 30 L88 66 Z" fill="#25334A" />
      <path
        d="M34 40 L44 30 Q48 26 52 30 L62 40 L57 37 L53 42 L48 36 L43 42 L39 37 Z"
        fill="#FFF9F5"
      />
      <g transform="translate(74 16)">
        {[0, 72, 144, 216, 288].map((deg) => (
          <ellipse key={deg} cx="0" cy="-6" rx="4.2" ry="6.2" fill="#F4B7C5" stroke="#fff" strokeWidth="0.8" transform={`rotate(${deg})`} />
        ))}
        <circle r="2.2" fill="#C62835" />
      </g>
    </svg>
  );
}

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

/** Peribahasa 継続は力なり dengan terjemahan Indonesia dan Inggris. */
export function Proverb({ className, compact = false }: { className?: string; compact?: boolean }) {
  return (
    <figure className={cn("text-white", className)}>
      <blockquote>
        <p
          lang="ja"
          className={cn(
            "auth-serif font-bold tracking-[0.12em] drop-shadow-[0_2px_10px_rgb(37_51_74/0.55)]",
            compact ? "text-2xl" : "text-4xl xl:text-5xl",
          )}
          style={{ lineHeight: 1.3 }}
        >
          継続は力なり
        </p>
      </blockquote>
      <figcaption className={cn("mt-2 font-sans drop-shadow-[0_1px_6px_rgb(37_51_74/0.6)]", compact ? "text-sm" : "text-base")}>
        <span className="block font-medium">Konsistensi adalah Kekuatan.</span>
        <span className="block opacity-85">Consistency is Power.</span>
      </figcaption>
    </figure>
  );
}
