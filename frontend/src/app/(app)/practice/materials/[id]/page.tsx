import type { Metadata } from "next";
import { Suspense } from "react";
import { LearningWorkspace } from "@/components/practice/learning-workspace";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Learning Workspace" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <LearningWorkspace />
    </Suspense>
  );
}
