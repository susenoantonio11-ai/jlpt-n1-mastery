import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

// Hanya halaman publik yang boleh diindeks. Halaman aplikasi butuh login.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: ["/login", "/register"], disallow: ["/api/"] },
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
