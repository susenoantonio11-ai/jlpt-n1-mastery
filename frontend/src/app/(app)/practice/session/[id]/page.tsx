import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { SessionPlayer } from "@/components/practice/session-player";

export const metadata: Metadata = { title: "Sesi latihan" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <SessionPlayer />
    </Suspense>
  );
}
