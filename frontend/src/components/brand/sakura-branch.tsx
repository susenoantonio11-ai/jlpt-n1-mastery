import { cn } from "@/lib/utils";

/**
 * Ranting sakura dekoratif (SVG orisinal, tanpa aset luar). aria-hidden dan
 * pointer-events none. Dipakai di pojok sidebar.
 */
const BLOSSOMS: { x: number; y: number; r: number; rot: number }[] = [
  { x: 58, y: 40, r: 11, rot: 10 },
  { x: 92, y: 22, r: 9, rot: 40 },
  { x: 120, y: 52, r: 12, rot: -15 },
  { x: 152, y: 30, r: 8, rot: 25 },
  { x: 30, y: 70, r: 9, rot: 60 },
  { x: 176, y: 62, r: 10, rot: -30 },
];

function Blossom({ x, y, r, rot }: { x: number; y: number; r: number; rot: number }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${rot})`}>
      {[0, 72, 144, 216, 288].map((a) => (
        <ellipse
          key={a}
          cx={0}
          cy={-r * 0.55}
          rx={r * 0.42}
          ry={r * 0.6}
          transform={`rotate(${a})`}
          fill="url(#sb-petal)"
          stroke="#fff"
          strokeOpacity={0.5}
          strokeWidth={0.6}
        />
      ))}
      <circle r={r * 0.2} fill="#c62835" opacity={0.75} />
    </g>
  );
}

export function SakuraBranch({ className, flip = false }: { className?: string; flip?: boolean }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 200 100"
      className={cn("pointer-events-none select-none", className)}
      style={flip ? { transform: "scaleX(-1)" } : undefined}
    >
      <defs>
        <radialGradient id="sb-petal" cx="50%" cy="80%" r="80%">
          <stop offset="0%" stopColor="#e98aa1" />
          <stop offset="55%" stopColor="#f6c4d0" />
          <stop offset="100%" stopColor="#fff1f4" />
        </radialGradient>
      </defs>
      <path
        d="M0 88 C30 76 48 58 70 48 S110 40 132 46 S170 52 200 40"
        fill="none"
        stroke="#6b4a44"
        strokeWidth={3.2}
        strokeLinecap="round"
      />
      <path d="M70 48 C78 34 88 28 98 22" fill="none" stroke="#6b4a44" strokeWidth={1.8} strokeLinecap="round" />
      <path d="M132 46 C142 38 148 34 156 30" fill="none" stroke="#6b4a44" strokeWidth={1.6} strokeLinecap="round" />
      <path d="M40 70 C36 72 32 72 28 70" fill="none" stroke="#6b4a44" strokeWidth={1.4} strokeLinecap="round" />
      {BLOSSOMS.map((b, i) => (
        <Blossom key={i} {...b} />
      ))}
      <circle cx={104} cy={36} r={3} fill="#e98aa1" />
      <circle cx={190} cy={44} r={2.6} fill="#e98aa1" />
    </svg>
  );
}
