import type { Metadata } from "next";
import { Suspense } from "react";
import { StudyCenter } from "@/components/cards/vk-study";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Hafalan kosakata & kanji" };

export default function Page() {
  return (
    <div className="manabi-glass manabi-omatsuri relative mx-auto max-w-[1360px] pb-6">
      <SceneBackdrop theme="omatsuri" />
      <Suspense fallback={<Skeleton className="mt-16 h-96 rounded-3xl" />}>
        <StudyCenter />
      </Suspense>
    </div>
  );
}
