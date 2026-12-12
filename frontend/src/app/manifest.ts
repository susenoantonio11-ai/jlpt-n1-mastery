import type { MetadataRoute } from "next";

// Ikon aplikasi MANABI (logo orisinal di atas latar warm white).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "MANABI 学び",
    short_name: "MANABI",
    description: "Platform belajar dan persiapan ujian JLPT N1 berbasis AI",
    start_url: "/dashboard",
    display: "standalone",
    background_color: "#FFF9F5",
    theme_color: "#C62835",
    icons: [
      { src: "/icons/manabi-180.png", sizes: "180x180", type: "image/png" },
      { src: "/icons/manabi-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
    ],
  };
}
