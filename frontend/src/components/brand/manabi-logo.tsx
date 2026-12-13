/**
 * Logo MANABI 学び (orisinal): matahari terbit merah, siluet Fuji navy, satu bunga sakura.
 * - ManabiLogo: versi lengkap untuk kartu login.
 * - ManabiMark: versi persegi ringkas untuk badge, header, favicon, dan ikon aplikasi
 *   (favicon kini memakai emblem baru di src/app/icon.png).
 */
export function ManabiLogo({ className, title = "Logo MANABI" }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 100 90" xmlns="http://www.w3.org/2000/svg" className={className} role="img" aria-label={title}>
      <circle cx="50" cy="36" r="28" fill="#C62835" />
      <path d="M3 76 L34 39 L50 55 L66 37 L97 76 Z" fill="#25334A" />
      <path d="M34 39 L50 55 L66 37 L57 47 L50 44 L43 50 Z" fill="#FFF9F5" />
      <g transform="translate(79 22)" fill="#F4B7C5">
        <ellipse cx="0" cy="-6" rx="4" ry="7" />
        <ellipse cx="6" cy="0" rx="4" ry="7" transform="rotate(90 6 0)" />
        <ellipse cx="0" cy="6" rx="4" ry="7" />
        <ellipse cx="-6" cy="0" rx="4" ry="7" transform="rotate(90 -6 0)" />
        <circle r="2" fill="#D4AF37" />
      </g>
    </svg>
  );
}

export function ManabiMark({ className, title }: { className?: string; title?: string }) {
  return (
    <svg
      viewBox="0 0 100 100"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <circle cx="50" cy="45" r="38" fill="#C62835" />
      <path d="M10 78 L37 48 L50 61 L62 45 L90 78 Z" fill="#25334A" />
      <path d="M37 48 L50 61 L62 45 L56 56 L50 52 L44 59 Z" fill="#FFF9F5" />
      <circle cx="73" cy="22" r="5" fill="#F4B7C5" />
    </svg>
  );
}
