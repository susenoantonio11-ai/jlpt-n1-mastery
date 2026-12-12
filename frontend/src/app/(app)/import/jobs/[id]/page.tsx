import type { Metadata } from "next";
import { Suspense } from "react";
import { JobReview } from "@/components/import/job-review";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Review import" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <JobReview />
    </Suspense>
  );
}
