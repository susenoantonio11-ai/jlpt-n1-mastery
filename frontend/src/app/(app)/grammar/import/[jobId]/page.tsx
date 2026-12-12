import type { Metadata } from "next";
import { Suspense } from "react";
import { GrammarImportReview } from "@/components/grammar/grammar-review";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Review import grammar" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <GrammarImportReview />
    </Suspense>
  );
}
