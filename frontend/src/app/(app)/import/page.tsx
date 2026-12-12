import type { Metadata } from "next";
import { Suspense } from "react";
import { ImportCenter } from "@/components/import/import-center";

export const metadata: Metadata = { title: "Document Import" };

export default function Page() {
  return (
    <Suspense>
      <ImportCenter />
    </Suspense>
  );
}
