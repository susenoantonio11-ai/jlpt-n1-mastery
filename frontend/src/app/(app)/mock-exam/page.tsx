import type { Metadata } from "next";
import { MockExam } from "@/components/practice/mock-exam";

export const metadata: Metadata = { title: "Mock Exam Center" };

export default function Page() {
  return <MockExam />;
}
