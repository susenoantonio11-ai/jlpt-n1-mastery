import Link from "next/link";

/**
 * Lambang resmi MANABI (aset dari antonio, tidak digambar ulang). Gambarnya punya latar peach bawaan,
 * jadi tepinya dipudarkan dengan mask radial supaya menyatu dengan gradasi peach di atas sidebar.
 * Ukuran dan posisi diatur lewat token --sb-logo-* di .manabi-sidebar (globals.css).
 */
export function Brand() {
  return (
    <Link href="/dashboard" className="manabi-sidebar-brand" aria-label="MANABI 学び, ke dashboard">
      {/* eslint-disable-next-line @next/next/no-img-element -- aset kecil statis, tidak perlu optimasi next/image */}
      <img src="/brand/manabi-emblem.webp" alt="MANABI 学び, 学び続ける、成長する" width={508} height={454} decoding="async" />
    </Link>
  );
}
