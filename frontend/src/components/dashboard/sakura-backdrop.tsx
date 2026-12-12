import { SakuraPetals } from "@/components/auth/japan-scene";

/**
 * Latar dashboard MANABI: gambar pemandangan yang SAMA dengan halaman login
 * (public/auth/manabi-japan-background.webp: Fuji, pagoda, jembatan merah, sakura),
 * full viewport, cover, center. Gambar dicerminkan horizontal supaya Fuji dan pagoda berada
 * di kanan atas seperti mockup, dan area kabut (bekas kartu login) jatuh di kiri yang memang
 * paling tertutup lapisan pastel dan kartu. Di atasnya lapisan pastel tipis (lebih terang di kiri dan
 * bawah) supaya teks dan kartu tetap terbaca. Semua di belakang konten (-z-10),
 * pointer-events none. Kelopak: 18 di desktop, 9 di mobile, mati saat prefers-reduced-motion
 * (diatur di globals.css). Di dark mode pemandangan diredupkan.
 */
export function SakuraBackdrop() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#f8edf2] dark:bg-[#17161d]">
      <div
        className="absolute inset-0 -scale-x-100 bg-[length:auto_150%] bg-[58%_75%] bg-no-repeat"
        style={{ backgroundImage: "url(/auth/manabi-japan-background.webp)" }}
      />
      {/* Lapisan pastel: kiri dan bawah lebih terang, kanan atas pemandangan terlihat jelas */}
      <div className="absolute inset-0 bg-[linear-gradient(90deg,rgb(255_247_250/0.66)_0%,rgb(255_247_250/0.32)_40%,rgb(255_247_250/0.12)_100%),linear-gradient(180deg,rgb(255_247_250/0.06)_0%,rgb(255_247_250/0.18)_35%,rgb(255_247_250/0.5)_100%)] dark:bg-[linear-gradient(90deg,rgb(20_20_31/0.78),rgb(20_20_31/0.62)),linear-gradient(180deg,rgb(20_20_31/0.1),rgb(20_20_31/0.4))]" />
      <div className="absolute inset-0 opacity-80 dark:opacity-35">
        <SakuraPetals className="z-0" count={18} />
      </div>
    </div>
  );
}
