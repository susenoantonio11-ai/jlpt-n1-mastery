import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminGate } from "@/components/auth/admin-gate";
import { QuestionDetailView } from "@/components/questions/question-detail";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Question · Question Bank" };

// Resources Studio > Question Bank > soal (admin): lihat, edit, verifikasi, hapus.
export default function Page() {
  return (
    <AdminGate>
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <QuestionDetailView />
      </Suspense>
    </AdminGate>
  );
}
