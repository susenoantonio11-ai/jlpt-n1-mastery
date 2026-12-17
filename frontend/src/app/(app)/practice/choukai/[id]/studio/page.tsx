import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ChoukaiStudio } from "@/components/choukai/choukai-studio";

export const metadata: Metadata = { title: "Choukai Studio" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-[640px] w-full" />}>
      <ChoukaiStudio />
    </Suspense>
  );
}
