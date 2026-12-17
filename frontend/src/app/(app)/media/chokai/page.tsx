import type { Metadata } from "next";
import { Suspense } from "react";
import { ChokaiImport } from "@/components/media/chokai-import";
import { AdminGate } from "@/components/auth/admin-gate";

export const metadata: Metadata = { title: "Import Soal Choukai" };

function Content() {
  return (
    <Suspense>
      <ChokaiImport />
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
