import type { Metadata } from "next";
import { GrammarImportCenter } from "@/components/grammar/grammar-import-center";
import { AdminGate } from "@/components/auth/admin-gate";

export const metadata: Metadata = { title: "Import dokumen grammar" };

function Content() {
  return <GrammarImportCenter />;
}

// Pembuatan konten (import, review, proses) hanya untuk admin. Backend juga menolak API-nya dengan 403.
export default function Page() {
  return (
    <AdminGate>
      <Content />
    </AdminGate>
  );
}
