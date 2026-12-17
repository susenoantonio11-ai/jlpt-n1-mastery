import type { Metadata } from "next";
import { Suspense } from "react";
import { JlptLibrary } from "@/components/media/jlpt-library";

export const metadata: Metadata = { title: "Media Library" };

// Media Library: katalog materi published per JLPT N5-N1 untuk semua user (baca-saja, tanpa upload).
// Pengelolaan file (upload, folder, transkripsi) pindah ke Content Studio > File Manager (admin).
export default function Page() {
  return (
    <Suspense>
      <JlptLibrary />
    </Suspense>
  );
}
