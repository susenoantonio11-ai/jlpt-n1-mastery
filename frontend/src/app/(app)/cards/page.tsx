import type { Metadata } from "next";
import { Suspense } from "react";
import { StudyCards } from "@/components/cards/study-cards";

export const metadata: Metadata = { title: "Kosakata & Kanji" };

export default function Page() {
  return (
    <Suspense>
      <StudyCards />
    </Suspense>
  );
}
