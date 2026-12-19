import type { Metadata } from "next";
import { AdminGate } from "@/components/auth/admin-gate";
import { QuestionBuilder } from "@/components/questions/question-builder";

export const metadata: Metadata = { title: "New question · Question Bank" };

// Soal manual (admin) langsung masuk Question Bank sebagai anggota koleksi "Manual questions".
export default function Page() {
  return (
    <AdminGate>
      <QuestionBuilder />
    </AdminGate>
  );
}
