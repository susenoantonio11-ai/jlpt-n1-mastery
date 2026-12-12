import Image from "next/image";
import { Noto_Serif_JP } from "next/font/google";
import { BrandMark, Proverb, SakuraPetals, SceneLights } from "@/components/auth/japan-scene";

// Serif hanya dipakai di halaman auth (peribahasa & judul ログイン), jadi dimuat di sini, bukan di root.
const notoSerifJp = Noto_Serif_JP({ variable: "--font-serif-jp", weight: ["600", "700"], preload: false });

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <div
      className={`auth-scene ${notoSerifJp.variable} relative min-h-svh overflow-x-hidden bg-[#fff9f5] lg:grid lg:h-svh lg:grid-cols-[3fr_2fr] lg:overflow-hidden`}
    >
      {/* Latar seluruh halaman: versi blur kecil dari pemandangan + lapisan pastel */}
      <div
        aria-hidden
        className="absolute inset-0 scale-110 bg-cover bg-center"
        style={{ backgroundImage: "url(/auth/scene-blur.webp)" }}
      />
      <div
        aria-hidden
        className="absolute inset-0 bg-[linear-gradient(160deg,rgb(233_230_245/0.75)_0%,rgb(255_249_245/0.55)_45%,rgb(244_183_197/0.45)_100%)]"
      />

      {/* Desktop: pemandangan ~60% kiri */}
      <section aria-label="Pemandangan Jepang" className="relative hidden overflow-hidden lg:block">
        <Image
          src="/auth/scene-desktop.webp"
          alt="Teras rumah kayu Jepang dengan lentera, pohon sakura, pagoda, jembatan merah, dan Gunung Fuji saat pagi"
          fill
          priority
          unoptimized
          sizes="60vw"
          className="object-cover object-center"
        />
        <SceneLights />
        {/* Gradasi kanan agar pemandangan menyatu dengan panel login */}
        <div aria-hidden className="absolute inset-y-0 right-0 w-40 bg-gradient-to-r from-transparent to-[rgb(233_230_245/0.85)]" />
        <div aria-hidden className="absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-[rgb(37_51_74/0.6)] via-[rgb(37_51_74/0.2)] to-transparent" />
        <div className="absolute top-6 left-8 flex items-center gap-2.5 rounded-full bg-white/70 py-1.5 pr-4 pl-2 shadow-sm backdrop-blur-md">
          <BrandMark className="h-7 w-9" />
          <span className="text-sm font-semibold text-[#25334A]">JLPT N1 Mastery</span>
        </div>
        <Proverb className="absolute bottom-10 left-10 max-w-md" />
      </section>

      {/* Mobile/tablet: banner pemandangan yang lebih sederhana + peribahasa tetap terlihat */}
      <section aria-label="Pemandangan Jepang" className="relative h-[38svh] min-h-60 overflow-hidden lg:hidden">
        <Image
          src="/auth/scene-mobile.webp"
          alt="Pagoda, jembatan merah, dan Gunung Fuji di antara pohon sakura"
          fill
          priority
          unoptimized
          sizes="100vw"
          className="object-cover object-[center_45%]"
        />
        <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-[rgb(37_51_74/0.65)] via-transparent to-transparent" />
        <div className="absolute top-4 left-4 flex items-center gap-2 rounded-full bg-white/75 py-1 pr-3 pl-1.5 shadow-sm backdrop-blur-md">
          <BrandMark className="h-6 w-8" />
          <span className="text-xs font-semibold text-[#25334A]">JLPT N1 Mastery</span>
        </div>
        <Proverb compact className="absolute bottom-10 left-5" />
      </section>

      <main className="relative z-10 -mt-6 flex items-start justify-center px-4 pb-10 lg:mt-0 lg:items-center lg:overflow-y-auto lg:px-10 lg:py-8">
        <div className="auth-card-in w-full max-w-[420px] rounded-[28px] border border-white/70 bg-white/75 p-6 shadow-[0_24px_60px_-20px_rgb(37_51_74/0.35)] backdrop-blur-[25px] sm:p-8">
          {children}
        </div>
      </main>

      <SakuraPetals />
    </div>
  );
}
