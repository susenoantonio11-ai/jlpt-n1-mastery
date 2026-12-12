import type { Metadata } from "next";
import { GrammarImportCenter } from "@/components/grammar/grammar-import-center";

export const metadata: Metadata = { title: "Import dokumen grammar" };

export default function Page() {
  return <GrammarImportCenter />;
}
