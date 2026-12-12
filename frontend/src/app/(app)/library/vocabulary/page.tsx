import type { Metadata } from "next";
import { Suspense } from "react";
import { VocabLibrary } from "@/components/vocab/vocab-library";

export const metadata: Metadata = { title: "Vocabulary Library" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <VocabLibrary />
    </Suspense>
  );
}
