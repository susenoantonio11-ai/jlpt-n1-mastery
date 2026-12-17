import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminGate } from "@/components/auth/admin-gate";
import { ContentStudio } from "@/components/content-studio/content-studio";

export const metadata: Metadata = { title: "Content Studio" };

export default function Page() {
  return (
    <AdminGate>
      <Suspense>
        <ContentStudio />
      </Suspense>
    </AdminGate>
  );
}
