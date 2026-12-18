import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

// Daun momiji (maple) SVG orisinal. Posisi, ukuran, kecepatan, drift, warna dan opasitas dibuat
// dengan generator deterministik (LCG), jadi markup server dan klien identik (tanpa hydration
// mismatch) tapi tiap daun tetap berbeda.
export const LEAF_PATH =
  "M50 4 C57 16 69 13 74 7 C76 20 88 22 96 20 C87 31 94 41 100 46 C86 48 82 59 87 69 C73 65 65 76 64 91 C55 82 45 82 36 96 C34 80 21 77 12 83 C17 69 9 60 0 57 C12 51 12 39 3 30 C18 32 25 23 24 10 C34 19 43 17 50 4 Z";
const COLORS = ["#c93627", "#df542f", "#e77936", "#b92c2b", "#e8a13e", "#a92b2b"];
const MAX = 26;

function seeded(seed: number) {
  let x = seed;
  return () => {
    x = (x * 1664525 + 1013904223) % 4294967296;
    return x / 4294967296;
  };
}
const r2 = (n: number) => Math.round(n * 100) / 100;
const LEAVES = (() => {
  const r = seeded(19102026);
  return Array.from({ length: MAX }, (_, i) => ({
    left: r2(((i + r()) / MAX) * 100),
    size: Math.round(13 + r() * 17),
    dur: r2(12 + r() * 16),
    delay: r2(r() * 26),
    a: Math.round(-55 + r() * 110),
    b: Math.round(-75 + r() * 150),
    c: Math.round(-95 + r() * 190),
    op: r2(0.42 + r() * 0.42),
    color: COLORS[Math.floor(r() * COLORS.length)],
  }));
})();

/**
 * Daun momiji berjatuhan. Dekoratif: aria-hidden, pointer-events none, mati saat
 * prefers-reduced-motion (globals.css). `count` = jumlah di desktop (maks 26),
 * di layar < md hanya separuhnya (26 -> 13).
 */
export function MomijiLeaves({ className, count = MAX }: { className?: string; count?: number }) {
  return (
    <div aria-hidden className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)}>
      {LEAVES.slice(0, Math.min(count, MAX)).map((l, i) => (
        <span
          key={i}
          className={cn("momiji-leaf", i % 2 === 1 && "hidden md:block")}
          style={
            {
              left: `${l.left}%`,
              width: l.size,
              height: l.size,
              color: l.color,
              animationDuration: `${l.dur}s`,
              animationDelay: `-${l.delay}s`,
              "--drift-a": `${l.a}px`,
              "--drift-b": `${l.b}px`,
              "--drift-c": `${l.c}px`,
              "--leaf-op": l.op,
            } as CSSProperties
          }
        >
          <svg viewBox="0 0 100 100">
            <path d={LEAF_PATH} fill="currentColor" />
            <path d="M50 8 L49 88 M49 48 L25 31 M49 59 L76 37 M49 70 L27 68" stroke="#7f241f" strokeOpacity={0.38} strokeWidth={2} fill="none" />
          </svg>
        </span>
      ))}
    </div>
  );
}

const CANOPY_COLORS = ["#c8231f", "#d93a22", "#e4552a", "#ed6a24", "#b81d1d", "#e5a52a", "#d7461f"];
const CANOPY = (() => {
  const r = seeded(18122026);
  const out: { x: number; y: number; size: number; rot: number; color: string; op: number }[] = [];
  // Rumpun di tepi atas (lebih rapat di kanan) dan menjuntai di tepi kanan, seperti dahan momiji di mockup
  for (let i = 0; i < 46; i++) {
    const t = r();
    const x = r2(30 + Math.pow(t, 0.55) * 72);
    out.push({ x, y: r2(-4 + r() * (6 + (x - 30) * 0.16)), size: Math.round(16 + r() * 22), rot: Math.round(r() * 360), color: CANOPY_COLORS[Math.floor(r() * CANOPY_COLORS.length)], op: r2(0.82 + r() * 0.18) });
  }
  for (let i = 0; i < 22; i++) {
    out.push({ x: r2(90 + r() * 12), y: r2(10 + r() * 52), size: Math.round(15 + r() * 20), rot: Math.round(r() * 360), color: CANOPY_COLORS[Math.floor(r() * CANOPY_COLORS.length)], op: r2(0.8 + r() * 0.2) });
  }
  return out;
})();

/**
 * Daun momiji diam (tidak beranimasi) di tepi atas dan kanan pemandangan dashboard, supaya Momiji lebih menonjol
 * seperti desain yang disetujui. Dekoratif: aria-hidden, pointer-events none, di belakang konten.
 */
export function MomijiCanopy({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)}>
      {CANOPY.map((l, i) => (
        <span
          key={i}
          className={cn("momiji-canopy-leaf", i % 3 === 2 && "hidden sm:block")}
          style={{ left: `${l.x}%`, top: `${l.y}%`, width: l.size, height: l.size, color: l.color, opacity: l.op, transform: `translate(-50%, -50%) rotate(${l.rot}deg)` }}
        >
          <svg viewBox="0 0 100 100">
            <path d={LEAF_PATH} fill="currentColor" />
            <path d="M50 8 L49 88 M49 48 L25 31 M49 59 L76 37 M49 70 L27 68" stroke="#6f1d18" strokeOpacity={0.32} strokeWidth={2.4} fill="none" />
          </svg>
        </span>
      ))}
    </div>
  );
}
