import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { LearningCenter } from "@/components/practice/learning-center";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata: Metadata = { title: "Learning Center" };

export default async function Page({ searchParams }: PageProps<"/practice">) {
  // Mode Ujian dipindah ke Exam Center. Tautan lama /practice?mode=exam&... tetap berfungsi.
  const sp = await searchParams;
  if (sp.mode === "exam") {
    const q = new URLSearchParams();
    for (const [key, v] of Object.entries(sp)) if (key !== "mode" && typeof v === "string") q.set(key, v);
    redirect(q.size ? `/exam?${q}` : "/exam");
  }
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <LearningCenter />
    </Suspense>
  );
}
