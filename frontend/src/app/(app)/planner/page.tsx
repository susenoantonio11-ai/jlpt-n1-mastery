import type { Metadata } from "next";
import { ModulePlaceholder } from "@/components/common/module-placeholder";

export const metadata: Metadata = { title: "Study Planner" };

export default function Page() {
  return (
    <ModulePlaceholder
      title={"Study Planner"}
      description={"Rencana belajar personal dan spaced repetition."}
      phase={6}
      planned={["Target harian dan jadwal mingguan", "Spaced repetition (SM-2) untuk soal dan kosakata", "Jadwal mock exam dan pengingat"]}
    />
  );
}
