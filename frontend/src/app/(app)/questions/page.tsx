import type { Metadata } from "next";
import { Suspense } from "react";
import { QuestionBank } from "@/components/questions/question-bank";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Question Bank" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <QuestionBank />
    </Suspense>
  );
}
