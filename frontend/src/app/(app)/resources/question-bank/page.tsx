import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminGate } from "@/components/auth/admin-gate";
import { QuestionBankWorkspace } from "@/components/question-bank/question-bank-workspace";

export const metadata: Metadata = { title: "Question Bank" };

// Resources Studio > Question Bank (admin only). Backend /question-bank/* juga menolak non-admin (403).
export default function Page() {
  return (
    <AdminGate>
      <Suspense>
        <QuestionBankWorkspace />
      </Suspense>
    </AdminGate>
  );
}
