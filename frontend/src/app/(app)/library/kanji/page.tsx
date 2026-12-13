import type { Metadata } from "next";
import { Suspense } from "react";
import { KanjiLibraryPage } from "@/components/kanji/kanji-library-page";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Kanji Library 漢字ライブラリ" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <KanjiLibraryPage />
    </Suspense>
  );
}
