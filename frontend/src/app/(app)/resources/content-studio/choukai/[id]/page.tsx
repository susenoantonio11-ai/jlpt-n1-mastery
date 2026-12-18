import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminGate } from "@/components/auth/admin-gate";
import { ChoukaiDetail } from "@/components/choukai/choukai-detail";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Choukai review · Content Studio" };

export default function Page() {
  return (
    <AdminGate>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ChoukaiDetail />
      </Suspense>
    </AdminGate>
  );
}
