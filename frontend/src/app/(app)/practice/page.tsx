import type { Metadata } from "next";
import { PracticeCenter } from "@/components/practice/practice-center";

export const metadata: Metadata = { title: "Practice Center" };

export default function Page() {
  return <PracticeCenter />;
}
