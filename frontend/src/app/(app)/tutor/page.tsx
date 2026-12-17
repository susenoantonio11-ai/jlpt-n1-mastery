import type { Metadata } from "next";
import { Suspense } from "react";
import { TutorChat } from "@/components/tutor/tutor-chat";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Manabi Sensei" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <TutorChat />
    </Suspense>
  );
}
