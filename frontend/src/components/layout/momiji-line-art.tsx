import { LEAF_PATH } from "@/components/theme/momiji-leaves";

/** Ornamen line-art daun momiji tipis untuk dasar sidebar. Murni hiasan, tanpa pemandangan. */
export function MomijiLineArt({ className }: { className?: string }) {
  const leaves = [
    { x: 150, y: 28, s: 0.62, r: 18 },
    { x: 196, y: 70, s: 0.42, r: -24 },
    { x: 18, y: 86, s: 0.36, r: 40 },
    { x: 92, y: 98, s: 0.28, r: -8 },
  ];
  return (
    <svg aria-hidden viewBox="0 0 256 150" preserveAspectRatio="xMidYMax meet" className={className} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      {/* ranting tipis */}
      <path d="M-4 138 C 60 120, 110 96, 168 84 S 236 58, 262 40" strokeWidth={1.1} />
      <path d="M118 100 C 126 88, 134 80, 150 74" strokeWidth={0.9} />
      <path d="M200 66 C 204 58, 206 52, 214 46" strokeWidth={0.9} />
      {/* garis ombak halus */}
      <path d="M-4 148 C 40 136, 80 142, 128 134 S 210 126, 262 132" strokeWidth={0.8} strokeOpacity={0.7} />
      {leaves.map((l, i) => (
        <g key={i} transform={`translate(${l.x} ${l.y}) rotate(${l.r}) scale(${l.s}) translate(-50 -50)`}>
          <path d={LEAF_PATH} strokeWidth={2.4 / l.s} />
          <path d="M50 14 L49 86 M49 48 L27 33 M49 56 L74 39 M49 66 L29 64 M49 70 L71 68" strokeWidth={1.3 / l.s} strokeOpacity={0.75} />
        </g>
      ))}
    </svg>
  );
}
