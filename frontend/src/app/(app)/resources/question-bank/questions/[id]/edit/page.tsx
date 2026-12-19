import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminGate } from "@/components/auth/admin-gate";
import { QuestionBuilder } from "@/components/questions/question-builder";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Edit question · Question Bank" };

export default function Page() {
  return (
    <AdminGate>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <QuestionBuilder edit />
      </Suspense>
    </AdminGate>
  );
}
