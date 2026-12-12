import type { Metadata } from "next";
import { Suspense } from "react";
import { QuestionDetailView } from "@/components/questions/question-detail";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Detail soal" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <QuestionDetailView />
    </Suspense>
  );
}
