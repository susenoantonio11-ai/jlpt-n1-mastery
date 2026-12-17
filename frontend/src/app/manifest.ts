import type { MetadataRoute } from "next";

// Web App Manifest MANABI. Ikon memakai simbol momiji 学び dari public/brand/.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "MANABI 学び",
    short_name: "MANABI",
    description: "AI-powered platform for learning Japanese and preparing for the JLPT N5 to N1",
    lang: "en",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    background_color: "#FFF8F2",
    theme_color: "#C9232B",
    icons: [
      { src: "/brand/favicon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/brand/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
