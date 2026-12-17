import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ChoukaiLearningMode } from "@/components/choukai/choukai-learning";

export const metadata: Metadata = { title: "Choukai Learning Mode" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <ChoukaiLearningMode />
    </Suspense>
  );
}
