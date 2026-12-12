import type { Metadata } from "next";
import { Suspense } from "react";
import { KanjiDetailView } from "@/components/library/kanji-detail";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Detail kanji" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <KanjiDetailView />
    </Suspense>
  );
}
