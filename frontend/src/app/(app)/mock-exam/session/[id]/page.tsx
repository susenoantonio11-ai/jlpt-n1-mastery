import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { MockExamSession } from "@/components/practice/mock-exam-session";

export const metadata: Metadata = { title: "Mock Examination" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <MockExamSession />
    </Suspense>
  );
}
