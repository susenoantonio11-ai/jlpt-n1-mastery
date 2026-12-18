import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminGate } from "@/components/auth/admin-gate";
import { ChoukaiAdminList } from "@/components/choukai/choukai-admin-list";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Choukai · Content Studio" };

export default function Page() {
  return (
    <AdminGate>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <ChoukaiAdminList />
      </Suspense>
    </AdminGate>
  );
}
