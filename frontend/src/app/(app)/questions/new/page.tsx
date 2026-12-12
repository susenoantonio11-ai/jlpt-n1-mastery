import type { Metadata } from "next";
import { QuestionBuilder } from "@/components/questions/question-builder";

export const metadata: Metadata = { title: "Soal baru" };

export default function Page() {
  return <QuestionBuilder />;
}
