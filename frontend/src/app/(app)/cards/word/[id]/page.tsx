import type { Metadata } from "next";
import { Suspense } from "react";
import { WordDetailPage } from "@/components/cards/vk-detail";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Detail kosakata" };

export default function Page() {
  return (
    // Tema Omatsuri yang sama dengan halaman Kosakata & Kanji
    <div className="manabi-glass manabi-omatsuri relative mx-auto max-w-[1360px] pb-6">
      <SceneBackdrop theme="omatsuri" />
      <Suspense fallback={<Skeleton className="mt-16 h-96 rounded-3xl" />}>
        <WordDetailPage />
      </Suspense>
    </div>
  );
}
