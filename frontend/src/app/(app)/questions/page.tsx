import type { Metadata } from "next";
import { Suspense } from "react";
import { QuestionList } from "@/components/questions/question-list";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Question Bank" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <QuestionList />
    </Suspense>
  );
}
