import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * Identitas resmi MANABI (satu-satunya komponen logo di aplikasi).
 * - Simbol: kotak merah membulat dengan daun momiji putih 7 kelopak dan 学び di tengah.
 *   Vektornya ada di public/brand/manabi-mark.svg (di-trace dari artwork yang disetujui antonio,
 *   tulisan 学び ikut menjadi outline sehingga tajam di semua ukuran dan tidak bergantung font).
 * - Logo horizontal: simbol di kiri, garis pemisah tipis, MANABI (serif) dan tagline 学び続ける、成長する di kanan.
 * Ukuran diatur token --mnb-* di .manabi-logo (globals.css), varian sm/md/lg, dan responsif.
 * Semua aset brand ada di public/brand/.
 */
export const MANABI_MARK_SRC = "/brand/manabi-mark.svg";
/** Daun momiji merah tanpa kotak dan tanpa tulisan, dipakai sidebar desain Dashboard Momiji (wordmark hanya MANABI). */
export const MANABI_LEAF_SRC = "/brand/manabi-leaf.svg";
export const MANABI_TAGLINE = "学び続ける、成長する";

type LogoSize = "sm" | "md" | "lg";

export function ManabiMark({
  className,
  title,
  testId,
  variant = "badge",
}: {
  className?: string;
  title?: string;
  testId?: string;
  variant?: "badge" | "leaf";
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- SVG statis kecil, tidak perlu optimasi next/image
    <img
      src={variant === "leaf" ? MANABI_LEAF_SRC : MANABI_MARK_SRC}
      alt={title ?? ""}
      aria-hidden={title ? undefined : true}
      width={100}
      height={100}
      decoding="async"
      data-testid={testId}
      className={cn("manabi-logo-mark", variant === "leaf" && "is-leaf", className)}
    />
  );
}

export function ManabiLogo({
  size = "md",
  tagline = true,
  href,
  label = "MANABI, 学び続ける、成長する",
  className,
  testId = "manabi-logo",
  mark = "badge",
}: {
  size?: LogoSize;
  /** badge = kotak merah dengan 学び (default), leaf = daun momiji saja (sidebar Dashboard Momiji). */
  mark?: "badge" | "leaf";
  tagline?: boolean;
  /** Bila diisi, logo menjadi tautan (mis. ke /dashboard). */
  href?: string;
  label?: string;
  className?: string;
  testId?: string;
}) {
  const body = (
    <>
      <ManabiMark testId={`${testId}-mark`} variant={mark} />
      {mark === "badge" && <span className="manabi-logo-divider" aria-hidden />}
      <span className="manabi-logo-copy" aria-hidden>
        <span className="manabi-logo-name">MANABI</span>
        {tagline && (
          <span lang="ja" className="manabi-logo-tagline" data-testid={`${testId}-tagline`}>
            {MANABI_TAGLINE}
          </span>
        )}
      </span>
    </>
  );
  const cls = cn("manabi-logo", `manabi-logo-${size}`, mark === "leaf" && "manabi-logo-leaf", className);
  if (href) {
    return (
      <Link href={href} className={cls} aria-label={label} data-testid={testId}>
        {body}
      </Link>
    );
  }
  return (
    <span role="img" className={cls} aria-label={label} data-testid={testId}>
      {body}
    </span>
  );
}
