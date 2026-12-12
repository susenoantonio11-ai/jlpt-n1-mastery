import type { Metadata } from "next";
import { Suspense } from "react";
import { VocabLibrary } from "@/components/vocab/vocab-library";

export const metadata: Metadata = { title: "Master Kotoba" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <VocabLibrary />
    </Suspense>
  );
}
