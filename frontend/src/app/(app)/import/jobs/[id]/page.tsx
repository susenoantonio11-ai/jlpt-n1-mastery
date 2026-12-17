import type { Metadata } from "next";
import { Suspense } from "react";
import { JobReview } from "@/components/import/job-review";
import { Skeleton } from "@/components/ui/skeleton";
import { AdminGate } from "@/components/auth/admin-gate";

export const metadata: Metadata = { title: "Review import" };

function Content() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <JobReview />
    </Suspense>
  );
}

// Pembuatan konten (import, review, proses) hanya untuk admin. Backend juga menolak API-nya dengan 403.
export default function Page() {
  return (
    <AdminGate>
      <Content />
    </AdminGate>
  );
}
