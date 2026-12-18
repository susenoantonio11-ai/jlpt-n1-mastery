import type { Metadata } from "next";
import { Suspense } from "react";
import { MediaAnalyticsDashboard } from "@/components/media/media-analytics";

export const metadata: Metadata = { title: "Media Library" };

// Media Library: dashboard analitik baca-saja dari resources yang ditransfer dari Question Bank (semua user login).
// Tanpa upload, edit, review, publish, atau transfer. Pengelolaan file ada di Content Studio > File Manager (admin).
export default function Page() {
  return (
    <Suspense>
      <MediaAnalyticsDashboard />
    </Suspense>
  );
}
