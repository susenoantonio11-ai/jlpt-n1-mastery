import type { Metadata, Viewport } from "next";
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

const DESCRIPTION = "MANABI 学び, an AI-powered platform for learning Japanese and preparing for the JLPT N5 to N1.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  applicationName: SITE_NAME,
  title: { default: "MANABI 学び | Japanese Learning Platform", template: "%s · MANABI 学び" },
  description: DESCRIPTION,
  // Identitas MANABI (simbol momiji 学び). Semua aset ada di public/brand/, kecuali /favicon.ico
  // (src/app/favicon.ico) yang wajib di root agar browser lama dan Google menemukannya.
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "16x16 32x32 48x48" },
      { url: "/brand/favicon.svg", type: "image/svg+xml" },
      { url: "/brand/favicon-96x96.png", type: "image/png", sizes: "96x96" },
    ],
    apple: [{ url: "/brand/apple-touch-icon.png", sizes: "180x180" }],
  },
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    title: "MANABI 学び | Japanese Learning Platform",
    description: DESCRIPTION,
    url: "/",
    locale: "en_US",
    alternateLocale: ["id_ID", "ja_JP"],
    images: [{ url: "/brand/og-image.jpg", width: 1200, height: 630, alt: "MANABI, 学び続ける、成長する" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "MANABI 学び",
    description: DESCRIPTION,
    images: ["/brand/og-image.jpg"],
  },
};

export const viewport: Viewport = { themeColor: "#C9232B" };

// Data terstruktur WebSite: dipakai Google untuk menentukan "nama situs" di hasil pencarian.
const websiteJsonLd = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: SITE_NAME,
  alternateName: ["MANABI 学び", "Manabi"],
  url: `${SITE_URL}/`,
  image: `${SITE_URL}/brand/icon-512.png`,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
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
