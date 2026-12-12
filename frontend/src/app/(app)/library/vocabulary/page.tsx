import type { Metadata } from "next";
import { Suspense } from "react";
import { VocabularyLibrary } from "@/components/library/vocabulary-library";

export const metadata: Metadata = { title: "Kosakata Library" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <VocabularyLibrary />
    </Suspense>
  );
}
