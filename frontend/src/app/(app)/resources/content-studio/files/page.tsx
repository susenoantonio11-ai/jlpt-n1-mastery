import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminGate } from "@/components/auth/admin-gate";
import { MediaLibrary } from "@/components/media/media-library";

export const metadata: Metadata = { title: "File Manager · Content Studio" };

// File Manager Content Studio (admin): folder, file asli di object storage, transkripsi. Dulu halaman /media.
export default function Page() {
  return (
    <AdminGate>
      <Suspense>
        <MediaLibrary />
      </Suspense>
    </AdminGate>
  );
}
