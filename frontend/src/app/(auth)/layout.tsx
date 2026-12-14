import { GlobalHeaderControls } from "@/components/common/global-header-controls";
import { Proverb } from "@/components/auth/japan-scene";
import { MomijiLeaves } from "@/components/theme/momiji-leaves";
import { AuthI18nProvider } from "@/lib/i18n/auth-i18n";

/**
 * Layout login/register MANABI, komposisi 70/30 sesuai mockup antonio:
 * - Desktop/tablet (>= 768px): panorama di kiri, panel ivory di kanan dengan tepi emas melengkung.
 *   Ornamen panel (ranting momiji, seigaiha, ombak, Fuji, pagoda, sakura) berasal dari mockup dan
 *   dipotong jadi tiga bagian (atas, tengah yang bisa direntang, bawah) agar pas di tinggi layar mana pun.
 * - HP: panorama jadi header (sekitar 34vh), panel di bawahnya.
 * Semua ukuran/warna diatur lewat token --login-* di globals.css (blok "Login MANABI 70/30").
 * Koi dan momiji sudah dilukis di gambar, jadi di sini hanya ada animasi daun jatuh yang ringan.
 */
export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <AuthI18nProvider>
      <div className="login-shell">
        <section className="login-pano" data-testid="login-pano">
          <div aria-hidden className="login-pano-image" />
          <MomijiLeaves className="login-leaves" count={10} />
          <div className="login-slogan" data-testid="login-slogan">
            <Proverb className="hidden md:block" />
            <Proverb className="md:hidden" compact />
          </div>
        </section>

        <main className="login-panel" data-testid="login-panel">
          <div aria-hidden className="login-deco">
            <div className="login-deco-top" />
            <div className="login-deco-mid" />
            <div className="login-deco-bot" />
          </div>
          <div aria-hidden className="login-deco-m-top" />
          <div aria-hidden className="login-deco-m-bot" />
          <div className="login-panel-scroll">
            <div className="login-panel-top">
              <GlobalHeaderControls />
            </div>
            <div className="login-panel-body">
              <div className="auth-card-in login-form-wrap">{children}</div>
            </div>
          </div>
        </main>
      </div>
    </AuthI18nProvider>
  );
}
