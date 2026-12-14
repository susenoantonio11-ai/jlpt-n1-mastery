import { LanguageSelect } from "@/components/auth/language-select";
import { LoginBranch, LoginFooterOrnament, LoginPanelEdge } from "@/components/auth/login-ornaments";
import { Proverb } from "@/components/auth/japan-scene";
import { MomijiLeaves } from "@/components/theme/momiji-leaves";
import { AuthI18nProvider } from "@/lib/i18n/auth-i18n";

/**
 * Layout login/register MANABI, komposisi 70/30:
 * - Desktop (>= 1200px): panorama 70% kiri, panel ivory 30% kanan, penuh setinggi layar tanpa celah.
 * - Tablet (768-1199px): sekitar 55/45.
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
          <LoginPanelEdge className="login-edge" />
        </section>

        <main className="login-panel" data-testid="login-panel">
          <LoginBranch className="login-branch" />
          <div aria-hidden className="login-seigaiha login-seigaiha-top" />
          <div className="login-panel-scroll">
            <div className="login-panel-top">
              <LanguageSelect />
            </div>
            <div className="login-panel-body">
              <div className="auth-card-in login-form-wrap">{children}</div>
            </div>
          </div>
          <LoginFooterOrnament className="login-footer-ornament" />
        </main>
      </div>
    </AuthI18nProvider>
  );
}
