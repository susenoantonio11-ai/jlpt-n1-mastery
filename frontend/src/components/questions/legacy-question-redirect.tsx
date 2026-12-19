"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect } from "react";
import { useAuth } from "@/components/auth/auth-provider";
import { Skeleton } from "@/components/ui/skeleton";
import { adminQuestionPath, learnerQuestionPath, QUESTION_BANK_HOME } from "@/lib/question-links";

/**
 * Question bank lama (/questions/*) sudah dihapus. Tautan lama (bookmark, riwayat browser, tautan di catatan)
 * dialihkan: admin ke Question Bank Resources Studio, learner ke tampilan soal / Learning Center.
 */
export function LegacyQuestionRedirect({ target }: { target: "list" | "detail" | "edit" | "new" }) {
  const { user, status } = useAuth();
  const router = useRouter();
  const params = useParams<{ id?: string }>();
  useEffect(() => {
    if (status === "loading" || (status === "authenticated" && !user)) return;
    const admin = user?.role === "admin";
    const id = params?.id;
    let href = admin ? QUESTION_BANK_HOME : "/practice";
    if (id && (target === "detail" || target === "edit")) {
      href = admin ? adminQuestionPath(id, target === "edit" ? "/edit" : "") : learnerQuestionPath(id);
    } else if (target === "new" && admin) {
      href = `${QUESTION_BANK_HOME}/questions/new`;
    }
    router.replace(href);
  }, [status, user, params, target, router]);
  return <Skeleton className="h-96 w-full" />;
}
