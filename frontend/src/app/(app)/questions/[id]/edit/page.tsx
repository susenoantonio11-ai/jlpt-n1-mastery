import type { Metadata } from "next";
import { Suspense } from "react";
import { QuestionBuilder } from "@/components/questions/question-builder";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Edit soal" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <QuestionBuilder edit />
    </Suspense>
  );
}
