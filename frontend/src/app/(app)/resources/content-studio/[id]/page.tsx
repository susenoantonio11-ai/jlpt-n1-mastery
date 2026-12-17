import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminGate } from "@/components/auth/admin-gate";
import { ContentDetail } from "@/components/content-studio/content-detail";

export const metadata: Metadata = { title: "Content Studio" };

export default function Page() {
  return (
    <AdminGate>
      <Suspense>
        <ContentDetail />
      </Suspense>
    </AdminGate>
  );
}
