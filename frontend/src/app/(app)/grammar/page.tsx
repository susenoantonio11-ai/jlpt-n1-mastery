import type { Metadata } from "next";
import { Suspense } from "react";
import { GrammarLibrary } from "@/components/grammar/grammar-library";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Grammar Library" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <GrammarLibrary />
    </Suspense>
  );
}
