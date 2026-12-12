import Image from "next/image";
import { Noto_Serif_JP } from "next/font/google";
import { ManabiMark } from "@/components/brand/manabi-logo";
import { Proverb, SakuraPetals, SceneLights } from "@/components/auth/japan-scene";

// Serif hanya dipakai di halaman auth (slogan & judul ログイン), jadi dimuat di sini, bukan di root.
const notoSerifJp = Noto_Serif_JP({ variable: "--font-serif-jp", weight: ["500", "600", "700"], preload: false });

function BrandBadge({ className }: { className?: string }) {
  return (
    <div
      className={`absolute flex items-center gap-2.5 rounded-[30px] bg-white/88 px-[17px] py-[9px] text-[13px] font-bold tracking-[0.06em] text-[#25334A] shadow-[0_4px_20px_rgb(0_0_0/0.08)] backdrop-blur-md ${className ?? ""}`}
    >
      <ManabiMark className="size-[27px]" />
      <span>MANABI</span>
    </div>
  );
}

/**
 * Layout login/register MANABI: pemandangan 60% kiri, panel form 40% kanan (desktop),
 * 55/45 di tablet, dan bertumpuk (pemandangan lalu kartu) di mobile.
 */
export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <div
      className={`auth-scene ${notoSerifJp.variable} min-h-svh overflow-x-hidden bg-[#F8EEF0] md:grid md:h-svh md:grid-cols-[55%_45%] md:overflow-hidden lg:grid-cols-[60%_40%]`}
    >
      <section
        aria-label="Pemandangan Jepang"
        className="relative h-[270px] overflow-hidden min-[481px]:h-[360px] md:h-auto md:min-h-svh"
      >
        {/* Desktop/tablet memakai pemandangan lebar, mobile memakai potongan tengah (pagoda + Fuji) */}
        <Image
          src="/auth/scene-desktop.webp"
          alt="Teras rumah kayu Jepang dengan lentera, maneki-neko, pohon sakura, pagoda, jembatan merah, dan Gunung Fuji saat pagi"
          fill
          priority
          unoptimized
          sizes="60vw"
          className="hidden object-cover object-center md:block"
        />
        <Image
          src="/auth/scene-mobile.webp"
          alt="Pagoda, jembatan merah, dan Gunung Fuji di antara pohon sakura"
          fill
          priority
          unoptimized
          sizes="100vw"
          className="object-cover object-[center_45%] md:hidden"
        />
        <SceneLights className="hidden md:block" />
        <div aria-hidden className="absolute inset-0 bg-[linear-gradient(to_top,rgb(25_27_39/0.62),transparent_40%)]" />
        <SakuraPetals className="z-10" />
        <BrandBadge className="top-4 left-4 z-20 min-[481px]:top-[26px] min-[481px]:left-[30px]" />
        <Proverb compact className="absolute bottom-5 left-5 z-20 min-[481px]:hidden" />
        <Proverb className="absolute bottom-7 left-[38px] z-20 hidden min-[481px]:block" />
      </section>

      <main className="flex items-center justify-center bg-[radial-gradient(circle_at_100%_100%,#F0DDE4,transparent_60%),#F8F5F6] px-5 py-[35px] md:overflow-y-auto md:p-[35px]">
        <div className="auth-card-in w-full max-w-[400px] rounded-[26px] border border-white/90 bg-white/91 px-[23px] py-[30px] shadow-[0_15px_50px_rgb(57_44_63/0.09)] backdrop-blur-md min-[481px]:px-[31px] min-[481px]:pt-9 min-[481px]:pb-[29px]">
          {children}
        </div>
      </main>
    </div>
  );
}
