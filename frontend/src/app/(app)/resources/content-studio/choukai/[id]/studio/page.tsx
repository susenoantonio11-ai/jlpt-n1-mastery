import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminGate } from "@/components/auth/admin-gate";
import { ChoukaiStudio } from "@/components/choukai/choukai-studio";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Choukai editor · Content Studio" };

export default function Page() {
  return (
    <AdminGate>
      <Suspense fallback={<Skeleton className="h-[640px] w-full" />}>
        <ChoukaiStudio />
      </Suspense>
    </AdminGate>
  );
}
