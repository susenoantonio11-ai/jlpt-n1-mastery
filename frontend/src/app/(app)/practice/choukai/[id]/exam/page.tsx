import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ChoukaiExamMode } from "@/components/choukai/choukai-exam";

export const metadata: Metadata = { title: "Choukai Exam Mode" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <ChoukaiExamMode />
    </Suspense>
  );
}
