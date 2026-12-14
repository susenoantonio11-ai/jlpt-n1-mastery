import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

// Ikan koi SVG orisinal yang berenang pelan di permukaan sungai. Dekoratif saja: aria-hidden,
// pointer-events none, berhenti bergerak saat prefers-reduced-motion (globals.css).
// Posisi dan kecepatan dari generator deterministik supaya markup server dan klien identik.

type Variant = { body: string; patch: string; spot?: string; fin: string };
const VARIANTS: Variant[] = [
  { body: "#fbf5ee", patch: "#d8402f", fin: "#f4e7dc" }, // kohaku
  { body: "#f29a3a", patch: "#f7c66b", fin: "#f6b566" }, // ogon jingga
  { body: "#fbf5ee", patch: "#cf3a2c", spot: "#2d2a2e", fin: "#ece2d8" }, // showa
  { body: "#e8582f", patch: "#fbe6c8", fin: "#f08a55" }, // merah
  { body: "#f7efe4", patch: "#e98a2e", fin: "#f1e2d2" }, // putih jingga
];

function seeded(seed: number) {
  let x = seed;
  return () => {
    x = (x * 1664525 + 1013904223) % 4294967296;
    return x / 4294967296;
  };
}
const r2 = (n: number) => Math.round(n * 100) / 100;
const MAX = 16;
const KOI = (() => {
  const r = seeded(14122026);
  return Array.from({ length: MAX }, (_, i) => ({
    top: r2(6 + ((i + r()) / MAX) * 80),
    size: Math.round(46 + r() * 34),
    dur: r2(26 + r() * 24),
    delay: r2(r() * 40),
    reverse: i % 2 === 1,
    variant: VARIANTS[Math.floor(r() * VARIANTS.length)],
    op: r2(0.72 + r() * 0.2),
  }));
})();

function Koi({ v }: { v: Variant }) {
  return (
    <svg viewBox="0 0 120 44" className="koi-body block h-auto w-full" aria-hidden>
      {/* ekor */}
      <path d="M24 22 C15 14 7 8 0 5 C4 13 7 18 9 22 C7 26 4 31 0 39 C7 36 15 30 24 22 Z" fill={v.fin} opacity="0.85" />
      {/* sirip dada */}
      <path d="M76 12 C72 4 64 1 58 2 C62 6 66 10 70 13 Z" fill={v.fin} opacity="0.8" />
      <path d="M76 32 C72 40 64 43 58 42 C62 38 66 34 70 31 Z" fill={v.fin} opacity="0.8" />
      {/* badan */}
      <path d="M104 22 C100 12 86 9 66 10 C48 11 32 15 21 22 C32 29 48 33 66 34 C86 35 100 32 104 22 Z" fill={v.body} />
      {/* corak */}
      <path d="M92 16 C86 13 76 13 72 17 C76 21 86 22 94 20 Z" fill={v.patch} />
      <path d="M62 13 C54 14 46 17 44 21 C50 24 60 23 66 19 Z" fill={v.patch} />
      <path d="M50 28 C44 29 38 28 34 25 C40 30 50 32 56 31 Z" fill={v.patch} opacity="0.9" />
      {v.spot && (
        <>
          <ellipse cx="80" cy="25" rx="4" ry="2.4" fill={v.spot} />
          <ellipse cx="54" cy="18" rx="3" ry="1.8" fill={v.spot} />
          <ellipse cx="38" cy="24" rx="2.6" ry="1.5" fill={v.spot} />
        </>
      )}
      {/* kilau punggung */}
      <path d="M98 21 C88 18 70 17 50 20" stroke="#fff" strokeOpacity="0.45" strokeWidth="1.4" fill="none" strokeLinecap="round" />
    </svg>
  );
}

/** Kawanan koi di sungai. `count` = jumlah di desktop (maks 16), di layar < md separuhnya. */
export function KoiPond({ className, count = MAX }: { className?: string; count?: number }) {
  return (
    <div aria-hidden data-testid="koi-pond" className={cn("pointer-events-none overflow-hidden", className)}>
      {KOI.slice(0, Math.min(count, MAX)).map((k, i) => (
        <span
          key={i}
          className={cn("koi-swim", k.reverse && "koi-swim-reverse", i % 2 === 1 && "hidden md:block")}
          style={
            {
              top: `${k.top}%`,
              width: k.size,
              opacity: k.op,
              animationDuration: `${k.dur}s`,
              animationDelay: `-${k.delay}s`,
            } as CSSProperties
          }
        >
          <Koi v={k.variant} />
        </span>
      ))}
    </div>
  );
}
