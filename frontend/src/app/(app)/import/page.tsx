import type { Metadata } from "next";
import { ImportCenter } from "@/components/import/import-center";

export const metadata: Metadata = { title: "Document Import" };

export default function Page() {
  return <ImportCenter />;
}
