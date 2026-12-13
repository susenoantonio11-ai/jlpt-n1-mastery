import type { Metadata } from "next";
import { Suspense } from "react";
import { KanjiDetailView } from "@/components/library/kanji-detail";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Detail kanji" };

export default function Page() {
  return (
    // Tema musim dingin yang sama dengan Kanji Library (kartu kaca + salju)
    <div className="manabi-glass manabi-winter">
      <SceneBackdrop theme="winter" />
      <div aria-hidden className="h-16 md:h-24" />
      <section className="bg-card rounded-[26px] border p-4 shadow-[0_18px_50px_rgb(37_51_74/0.12)] sm:p-6">
        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <KanjiDetailView />
        </Suspense>
      </section>
    </div>
  );
}
