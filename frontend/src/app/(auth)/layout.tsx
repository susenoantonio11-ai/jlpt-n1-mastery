import { Proverb, SakuraPetals } from "@/components/auth/japan-scene";
import { KoiPond } from "@/components/theme/koi-pond";
import { MomijiLeaves } from "@/components/theme/momiji-leaves";

/**
 * Layout login/register MANABI: satu pemandangan full-screen (cover, center) di belakang seluruh
 * halaman. Sisi kanan transparan, hanya kartu kaca (frosted glass) yang mengapung di atasnya.
 * Urutan lapisan: pemandangan (z-0) -> kelopak sakura (z-[1]) -> badge, slogan, kartu (z-10).
 * Kelopak tetap terlihat di seluruh viewport, termasuk di balik kartu kaca, tanpa menghalangi klik.
 */
export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="auth-scene relative isolate min-h-svh overflow-x-hidden bg-[#e9dce8]">
      {/* Pemandangan full-screen. Gradasi tipis di kiri bawah hanya untuk keterbacaan slogan. */}
      <div
        aria-hidden
        className="fixed inset-0 z-0 bg-cover bg-[54%_center] bg-no-repeat md:bg-[40%_center]"
        style={{ backgroundImage: "url(/auth/manabi-panorama-background.webp)" }}
      />
      <div
        aria-hidden
        className="fixed inset-0 z-0 bg-[radial-gradient(ellipse_at_0%_100%,rgb(27_24_35/0.45),transparent_45%),linear-gradient(90deg,rgb(255_240_246/0.02),rgb(255_240_246/0.10))]"
      />
      {/* Koi di area sungai panorama (kiri bawah di desktop, bawah di HP) */}
      <KoiPond className="fixed right-[4%] bottom-[3%] left-[4%] z-0 h-[24%] md:right-[38%] md:bottom-[1%] md:left-[18%] md:h-[30%]" />
      <SakuraPetals className="fixed z-[1]" count={14} />
      <MomijiLeaves className="fixed z-[1]" count={18} />

      <div className="absolute top-4 left-4 z-10 flex items-center gap-2.5 rounded-full border border-white/90 bg-white/88 px-[13px] py-[7px] text-[13px] font-extrabold tracking-[0.04em] shadow-[0_6px_22px_rgb(48_35_54/0.12)] backdrop-blur-md md:top-[26px] md:left-[30px] md:px-[17px] md:py-[9px] md:text-[15px]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/manabi-mark.png" alt="" aria-hidden className="size-[27px] object-contain md:size-8" />
        <span className="text-[#BD252D]">MANABI</span>
      </div>

      <div className="relative z-10 grid min-h-svh grid-cols-1 p-4 pt-[78px] pb-[118px] md:grid-cols-[minmax(0,1fr)_minmax(360px,46%)] md:items-center md:p-[18px] lg:grid-cols-[minmax(0,1fr)_minmax(420px,40%)] lg:p-[clamp(22px,3vw,48px)]">
        <Proverb className="absolute right-4 bottom-2 left-4 px-3 py-2.5 md:hidden" compact />
        <Proverb className="hidden max-w-[520px] self-end justify-self-start px-[22px] pt-5 pb-[17px] md:block" />

        {/* Kontainer kanan sengaja transparan: tanpa background, border, shadow, atau blur */}
        <main className="flex items-center justify-center bg-transparent md:px-3 md:py-8">
          <div className="auth-card-in w-full max-w-[420px] rounded-[24px] border border-white/80 bg-[rgb(255_247_251/0.74)] px-[21px] pt-[22px] pb-[19px] text-center shadow-[0_18px_55px_rgb(51_37_66/0.17),inset_0_1px_0_rgb(255_255_255/0.72)] backdrop-blur-[19px] backdrop-saturate-[1.35] md:max-w-[440px] md:rounded-[30px] md:bg-[rgb(255_247_251/0.66)] md:px-8 md:pt-[30px] md:pb-[25px]">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
