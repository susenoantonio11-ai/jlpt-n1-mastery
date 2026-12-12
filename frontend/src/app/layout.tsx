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

export const metadata: Metadata = {
  title: { default: "MANABI 学び | Japanese Learning Platform", template: "%s · MANABI 学び" },
  description: "Platform belajar dan persiapan ujian JLPT N1 berbasis AI",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="id"
      suppressHydrationWarning
      className={`${inter.variable} ${notoJp.variable} ${notoSerifJp.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full">
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          {children}
          <Toaster richColors position="top-right" />
        </ThemeProvider>
      </body>
    </html>
  );
}
