import type { Metadata } from "next";
import { Suspense } from "react";
import { ImportCenter } from "@/components/import/import-center";
import { AdminGate } from "@/components/auth/admin-gate";

export const metadata: Metadata = { title: "Document Import" };

function Content() {
  return (
    <Suspense>
      <ImportCenter />
    </Suspense>
  );
}

// Pembuatan konten (import, review, proses) hanya untuk admin. Backend juga menolak API-nya dengan 403.
export default function Page() {
  return (
    <AdminGate>
      <Content />
    </AdminGate>
  );
}
