import type { Metadata } from "next";
import { StudyPlanner } from "@/components/planner/study-planner";

export const metadata: Metadata = { title: "Study Planner" };

export default function Page() {
  return <StudyPlanner />;
}
