import { cn } from "@/lib/utils";

/**
 * Maskot AI Tutor "マナビ先生": robot kecil berhelm putih, visor gelap, headphone merah MANABI.
 * Gambar SVG orisinal (bukan karakter yang sudah ada). `pose` "book" memegang buku, "wave" mengangkat jari.
 */
export function TutorMascot({ className, pose = "book" }: { className?: string; pose?: "book" | "wave" }) {
  return (
    <svg viewBox="0 0 120 130" className={cn("drop-shadow-[0_8px_8px_rgb(70_40_50/0.14)]", className)} aria-hidden>
      {/* badan */}
      <path d="M38 92c0-10 10-17 22-17s22 7 22 17v22c0 6-5 10-11 10H49c-6 0-11-4-11-10z" fill="#fbf8f7" stroke="#e3d7d6" strokeWidth="1.5" />
      <circle cx="60" cy="98" r="5" fill="#c91f35" />
      {/* kepala */}
      <rect x="22" y="14" width="76" height="64" rx="30" fill="#fdfbfa" stroke="#e3d7d6" strokeWidth="1.5" />
      <rect x="31" y="26" width="58" height="40" rx="19" fill="#2b2230" />
      {/* mata senyum */}
      <path d="M43 47q6-8 12 0" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" />
      <path d="M65 47q6-8 12 0" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" />
      <path d="M52 56q8 6 16 0" fill="none" stroke="#f3a9b1" strokeWidth="3" strokeLinecap="round" />
      {/* headphone */}
      <path d="M24 44a36 36 0 0 1 72 0" fill="none" stroke="#c91f35" strokeWidth="5" strokeLinecap="round" />
      <rect x="12" y="36" width="14" height="24" rx="7" fill="#c91f35" />
      <rect x="94" y="36" width="14" height="24" rx="7" fill="#c91f35" />
      <rect x="8" y="44" width="5" height="10" rx="2.5" fill="#a9152a" />
      {pose === "book" ? (
        <g>
          {/* buku merah */}
          <path d="M40 96l20 4 20-4v22l-20 4-20-4z" fill="#c91f35" />
          <path d="M60 100v22" stroke="#8f1123" strokeWidth="2" />
          <path d="M44 101l12 2.5M44 106l12 2.5M64 103.5l12-2.5M64 108.5l12-2.5" stroke="#f6c9cf" strokeWidth="1.6" strokeLinecap="round" />
          <ellipse cx="38" cy="106" rx="6" ry="7" fill="#fbf8f7" stroke="#e3d7d6" />
          <ellipse cx="82" cy="106" rx="6" ry="7" fill="#fbf8f7" stroke="#e3d7d6" />
        </g>
      ) : (
        <g>
          <path d="M82 96c6-6 10-14 10-22" fill="none" stroke="#fbf8f7" strokeWidth="9" strokeLinecap="round" />
          <path d="M82 96c6-6 10-14 10-22" fill="none" stroke="#e3d7d6" strokeWidth="1.2" strokeLinecap="round" strokeDasharray="0 0" opacity=".6" />
          <rect x="88" y="62" width="7" height="14" rx="3.5" fill="#fbf8f7" stroke="#e3d7d6" />
          <ellipse cx="38" cy="104" rx="6" ry="7" fill="#fbf8f7" stroke="#e3d7d6" />
          <path d="M100 58l5-4M102 66l6 0M99 50l3-5" stroke="#c91f35" strokeWidth="2.4" strokeLinecap="round" />
        </g>
      )}
    </svg>
  );
}

/** Sapuan kuas merah tipis di bawah subjudul (dekoratif). */
export function BrushStroke({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 320 40" className={className} aria-hidden preserveAspectRatio="none">
      <path
        d="M10 9C58 3 142 1 214 4c40 2 72 1 104-3-8 6-9 12-2 17-6 6-4 12 4 16-48 6-118 8-196 6-48-1-86 1-122 4 7-5 8-11 2-16 6-5 7-11 1-15 3-2 6-3 9-4z"
        fill="#c91f35"
      />
      <path d="M260 33c20-1 40-3 58-7" fill="none" stroke="#c91f35" strokeWidth="2" strokeLinecap="round" opacity=".7" />
    </svg>
  );
}
