import type { MetadataRoute } from "next";

// Ikon aplikasi MANABI: lambang 学び + buku dari emblem baru (tanpa tulisan agar terbaca di ukuran kecil).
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
      { src: "/icons/manabi-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/manabi-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
