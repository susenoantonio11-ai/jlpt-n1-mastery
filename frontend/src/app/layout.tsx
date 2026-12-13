import type { Metadata } from "next";
import { Geist_Mono, Inter, Noto_Sans_JP, Noto_Serif_JP } from "next/font/google";
import { ThemeProvider } from "@/components/common/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

const inter = Inter({ variable: "--font-sans-latin", subsets: ["latin"] });
const notoJp = Noto_Sans_JP({ variable: "--font-sans-jp", weight: ["400", "500", "700"], preload: false });
// Serif Jepang untuk aksen brand (学び, ログイン, slogan). preload false: hanya diunduh bila dipakai.
const notoSerifJp = Noto_Serif_JP({ variable: "--font-serif-jp", weight: ["500", "600", "700"], preload: false });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

import { SITE_NAME, SITE_URL } from "@/lib/site";

const DESCRIPTION = "MANABI 学び, platform belajar bahasa Jepang dan persiapan ujian JLPT N5 sampai N1 berbasis AI.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  applicationName: SITE_NAME,
  title: { default: "MANABI 学び | Japanese Learning Platform", template: "%s · MANABI 学び" },
  description: DESCRIPTION,
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    title: "MANABI 学び | Japanese Learning Platform",
    description: DESCRIPTION,
    url: "/",
    locale: "id_ID",
  },
  twitter: { card: "summary_large_image", title: "MANABI 学び", description: DESCRIPTION },
};

// Data terstruktur WebSite: dipakai Google untuk menentukan "nama situs" di hasil pencarian.
const websiteJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: SITE_NAME,
  alternateName: ["MANABI 学び", "Manabi"],
  url: `${SITE_URL}/`,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="id"
      suppressHydrationWarning
      className={`${inter.variable} ${notoJp.variable} ${notoSerifJp.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(websiteJsonLd).replace(/</g, "\\u003c") }}
        />
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          {children}
          <Toaster richColors position="top-right" />
        </ThemeProvider>
      </body>
    </html>
  );
}
