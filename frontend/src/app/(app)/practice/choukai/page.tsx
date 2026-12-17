import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ChoukaiMaterials } from "@/components/choukai/choukai-materials";

export const metadata: Metadata = { title: "Choukai" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <ChoukaiMaterials />
    </Suspense>
  );
}
