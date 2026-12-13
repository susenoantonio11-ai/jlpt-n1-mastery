import type { Metadata } from "next";
import { Suspense } from "react";
import { StudyPlanner } from "@/components/planner/study-planner";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Study Planner" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <StudyPlanner />
    </Suspense>
  );
}
