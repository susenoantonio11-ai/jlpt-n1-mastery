import type { Metadata } from "next";
import { Suspense } from "react";
import { LearningMaterialsPicker } from "@/components/practice/learning-materials-picker";

export const metadata: Metadata = { title: "Learning Materials" };

// Learning Center > Learning Materials: level JLPT + satu atau beberapa kategori, lalu Start Learning.
export default function Page() {
  return (
    <Suspense>
      <LearningMaterialsPicker />
    </Suspense>
  );
}
