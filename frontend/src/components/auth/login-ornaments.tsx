import { LEAF_PATH } from "@/components/theme/momiji-leaves";

/** Daun momiji statis dan tipis untuk hiasan panel (bukan animasi). */
function Leaf({ x, y, size, rotate, color, opacity }: { x: number; y: number; size: number; rotate: number; color: string; opacity: number }) {
  return (
    <path
      d={LEAF_PATH}
      fill={color}
      opacity={opacity}
      transform={`translate(${x} ${y}) rotate(${rotate} ${size / 2} ${size / 2}) scale(${size / 100})`}
    />
  );
}

/** Ranting momiji samar di sudut kiri atas panel login. */
export function LoginBranch({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 220 160" className={className}>
      <path d="M-6 18 C40 30 78 44 118 72 M40 30 C52 52 58 70 60 92 M86 50 C104 46 126 40 150 42" stroke="#7a3a2a" strokeOpacity={0.35} strokeWidth={2.4} fill="none" strokeLinecap="round" />
      <Leaf x={100} y={58} size={34} rotate={20} color="#c93627" opacity={0.85} />
      <Leaf x={140} y={26} size={28} rotate={-15} color="#df542f" opacity={0.8} />
      <Leaf x={46} y={80} size={30} rotate={35} color="#b92c2b" opacity={0.78} />
      <Leaf x={18} y={22} size={24} rotate={-30} color="#e77936" opacity={0.72} />
      <Leaf x={70} y={20} size={22} rotate={10} color="#c93627" opacity={0.7} />
    </svg>
  );
}

/** Ornamen bawah panel: pita seigaiha, garis emas, ombak merah lembut, dan beberapa daun momiji. */
export function LoginFooterOrnament({ className }: { className?: string }) {
  return (
    <div aria-hidden className={className}>
      <div className="login-seigaiha absolute inset-x-0 bottom-0 h-full" />
      <svg viewBox="0 0 400 90" preserveAspectRatio="none" className="absolute inset-x-0 bottom-0 h-[62%] w-full">
        <path d="M0 40 C60 18 110 52 170 34 C230 16 290 46 340 30 C368 22 388 24 400 28 L400 90 L0 90 Z" fill="#c2362c" opacity={0.24} />
        <path d="M0 58 C70 38 120 70 190 52 C250 36 310 64 360 50 C380 45 392 45 400 47 L400 90 L0 90 Z" fill="#b8322a" opacity={0.42} />
        <path d="M0 40 C60 18 110 52 170 34 C230 16 290 46 340 30 C368 22 388 24 400 28" stroke="var(--login-gold)" strokeOpacity={0.7} strokeWidth={1.4} fill="none" vectorEffect="non-scaling-stroke" />
      </svg>
      <svg viewBox="0 0 400 90" className="absolute inset-x-0 bottom-0 h-full w-full">
        <Leaf x={24} y={18} size={20} rotate={25} color="#c93627" opacity={0.55} />
        <Leaf x={330} y={8} size={18} rotate={-20} color="#df542f" opacity={0.5} />
        <Leaf x={368} y={30} size={14} rotate={40} color="#e8a13e" opacity={0.5} />
      </svg>
    </div>
  );
}

/** Tepi panel yang melengkung dengan garis emas, menempel di sisi kanan panorama (desktop/tablet). */
export function LoginPanelEdge({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 30 1000" preserveAspectRatio="none" className={className}>
      <path d="M30 0 L18 0 C4 220 24 470 12 720 C6 860 14 940 20 1000 L30 1000 Z" fill="var(--login-bg)" />
      <path d="M18 0 C4 220 24 470 12 720 C6 860 14 940 20 1000" stroke="var(--login-gold)" strokeWidth={2.2} fill="none" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
