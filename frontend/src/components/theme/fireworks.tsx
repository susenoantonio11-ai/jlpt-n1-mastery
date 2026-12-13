import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

// Kembang api CSS murni: tiap ledakan = kilatan pusat + percikan yang memancar lalu meredup.
// Posisi, warna, ukuran, durasi dan jeda dibuat generator deterministik (LCG) supaya markup
// server dan klien identik (tanpa hydration mismatch).
const MAX = 9;
const SPARKS = 14;
const COLORS = ["#ff5ca8", "#ffd15a", "#55d9ff", "#b78bff", "#ff835e", "#ff9ec4"];

function seeded(seed: number) {
  let x = seed;
  return () => {
    x = (x * 1664525 + 1013904223) % 4294967296;
    return x / 4294967296;
  };
}
const r2 = (n: number) => Math.round(n * 100) / 100;
const BURSTS = (() => {
  const r = seeded(7082026);
  return Array.from({ length: MAX }, (_, i) => ({
    // tersebar di langit (atas), menghindari tepi kiri yang tertutup sidebar
    x: r2(18 + ((i + r()) / MAX) * 74),
    y: r2(5 + r() * 30),
    radius: Math.round(46 + r() * 56),
    color: COLORS[i % COLORS.length],
    dur: r2(4.2 + r() * 3.6),
    delay: r2(r() * 8),
    tilt: Math.round(r() * 30),
  }));
})();

/**
 * Ledakan kembang api di langit malam. Dekoratif: aria-hidden, pointer-events none, mati saat
 * prefers-reduced-motion (globals.css). `count` = jumlah di desktop (maks 9), di bawah md separuhnya.
 */
export function Fireworks({ className, count = MAX }: { className?: string; count?: number }) {
  return (
    <div aria-hidden className={cn("pointer-events-none absolute inset-0 overflow-hidden mix-blend-screen", className)}>
      {BURSTS.slice(0, Math.min(count, MAX)).map((b, i) => (
        <span
          key={i}
          className={cn("hanabi-burst", i % 2 === 1 && "hidden md:block")}
          style={
            {
              left: `${b.x}%`,
              top: `${b.y}%`,
              "--fw": b.color,
              "--fw-r": `${b.radius}px`,
              "--fw-dur": `${b.dur}s`,
              "--fw-delay": `-${b.delay}s`,
              transform: `rotate(${b.tilt}deg)`,
            } as CSSProperties
          }
        >
          <span className="hanabi-flash" />
          {Array.from({ length: SPARKS }, (_, k) => (
            <span key={k} className="hanabi-spark" style={{ "--a": `${(360 / SPARKS) * k}deg` } as CSSProperties} />
          ))}
        </span>
      ))}
    </div>
  );
}
