import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ChoukaiDetail } from "@/components/choukai/choukai-detail";

export const metadata: Metadata = { title: "Materi Choukai" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <ChoukaiDetail />
    </Suspense>
  );
}
