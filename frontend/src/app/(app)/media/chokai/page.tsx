import type { Metadata } from "next";
import { Suspense } from "react";
import { ChokaiImport } from "@/components/media/chokai-import";

export const metadata: Metadata = { title: "Import Soal Choukai" };

export default function Page() {
  return (
    <Suspense>
      <ChokaiImport />
    </Suspense>
  );
}
