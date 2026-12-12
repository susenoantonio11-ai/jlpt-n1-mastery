import { SakuraPetals } from "@/components/auth/japan-scene";

/**
 * Latar dashboard MANABI: pemandangan (pagoda, Fuji, jembatan merah) samar di kanan atas,
 * gradasi pastel, dan kelopak sakura jatuh. Semua di belakang konten (-z-10) dan
 * pointer-events none, jadi tidak menghalangi klik. Animasi mati saat prefers-reduced-motion
 * (diatur di globals.css). Di dark mode pemandangan diredupkan.
 */
export function SakuraBackdrop() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div className="absolute inset-0 bg-[linear-gradient(135deg,#f8eef0_0%,#eef0fa_48%,#fff4ee_100%)] dark:bg-[linear-gradient(135deg,#17161d_0%,#1d1c27_60%,#211a22_100%)]" />
      <div
        className="absolute top-0 right-0 h-[min(80vh,760px)] w-[min(60vw,720px)] bg-cover bg-[center_top] opacity-80 dark:opacity-[0.14]"
        style={{
          backgroundImage: "url(/auth/dashboard-scene.webp)",
          maskImage: "linear-gradient(to left, #000 45%, transparent), linear-gradient(to bottom, #000 50%, transparent)",
          maskComposite: "intersect",
          WebkitMaskImage: "linear-gradient(to left, #000 45%, transparent), linear-gradient(to bottom, #000 50%, transparent)",
          WebkitMaskComposite: "source-in",
        }}
      />
      {/* Lapisan terang agar teks dan kartu tetap mudah dibaca */}
      <div className="absolute inset-0 bg-[linear-gradient(180deg,rgb(255_247_250/0.15),rgb(255_247_250/0.7)_70%)] dark:bg-[linear-gradient(180deg,rgb(20_20_30/0.55),rgb(20_20_30/0.85))]" />
      <div className="absolute inset-0 opacity-55 dark:opacity-25">
        <SakuraPetals className="z-0" count={12} />
      </div>
    </div>
  );
}
