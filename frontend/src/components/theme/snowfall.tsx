import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

// Salju ringan: titik putih bulat (CSS murni), posisi/ukuran/kecepatan/angin/opasitas dibuat
// generator deterministik (LCG) supaya markup server dan klien identik.
const MAX = 84;

function seeded(seed: number) {
  let x = seed;
  return () => {
    x = (x * 1664525 + 1013904223) % 4294967296;
    return x / 4294967296;
  };
}
const r2 = (n: number) => Math.round(n * 100) / 100;
const FLAKES = (() => {
  const r = seeded(13122026);
  return Array.from({ length: MAX }, (_, i) => {
    const big = r() > 0.88;
    return {
      left: r2(((i + r()) / MAX) * 100),
      size: r2(big ? 5 + r() * 4 : 1.5 + r() * 3),
      dur: r2(9 + r() * 14),
      delay: r2(r() * 22),
      d1: Math.round(-25 + r() * 50),
      d2: Math.round(-55 + r() * 110),
      d3: Math.round(-80 + r() * 160),
      d4: Math.round(-110 + r() * 220),
      alpha: r2(0.35 + r() * 0.6),
      breeze: r() > 0.78,
    };
  });
})();

/**
 * Salju turun. Dekoratif: aria-hidden, pointer-events none, mati saat prefers-reduced-motion
 * (globals.css). `count` = jumlah di desktop (maks 84), di layar < md hanya separuhnya (42).
 */
export function Snowfall({ className, count = MAX }: { className?: string; count?: number }) {
  return (
    <div aria-hidden className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)}>
      {FLAKES.slice(0, Math.min(count, MAX)).map((f, i) => (
        <span
          key={i}
          className={cn("snowflake", f.breeze && "snowflake-breeze", i % 2 === 1 && "hidden md:block")}
          style={
            {
              left: `${f.left}%`,
              width: f.size,
              height: f.size,
              animationDuration: `${f.dur}s`,
              animationDelay: `-${f.delay}s`,
              "--d1": `${f.d1}px`,
              "--d2": `${f.d2}px`,
              "--d3": `${f.d3}px`,
              "--d4": `${f.d4}px`,
              "--alpha": f.alpha,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}
