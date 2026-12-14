"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { questionDetailSchema, type QuestionDetail } from "@/lib/question-schemas";
import { AIAssistant } from "./ai-assistant";
import { QuestionForm } from "./question-form";
import { useI18n } from "@/lib/i18n/auth-i18n";

export function QuestionBuilder({ edit = false }: { edit?: boolean }) {
  return edit ? <EditLoader /> : <NewQuestion />;
}

function NewQuestion() {
  const { t: tx } = useI18n();
  return (
    <>
      <PageHeader title={tx("qb2.manual_question_builder")} description={tx("qb2.buat_soal_sendiri_kunci_jawaban")} />
      <QuestionForm aiSlot={(f, set) => <AIAssistant f={f} set={set} />} />
    </>
  );
}

function EditLoader() {
  const { t: tx } = useI18n();
  const { id } = useParams<{ id: string }>();
  const [q, setQ] = useState<QuestionDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api(`/questions/${id}`, questionDetailSchema)
      .then(setQ)
      .catch((e) => setErr(e instanceof Error ? e.message : ""));
  }, [id]);
  if (err !== null)
    return (
      <Alert variant="destructive">
        <AlertDescription>{err || tx("qb2.gagal_memuat")}</AlertDescription>
      </Alert>
    );
  if (!q) return <Skeleton className="h-96 w-full" />;
  if (!q.is_own)
    return (
      <Alert>
        <AlertDescription>{tx("qb2.soal_contoh_sistem_tidak_bisa")}</AlertDescription>
      </Alert>
    );
  return (
    <>
      <PageHeader title={tx("qb2.edit_code", { code: q.code })} description={tx("qb2.setiap_simpan_membuat_revisi_baru")} />
      <QuestionForm initial={q} aiSlot={(f, set) => <AIAssistant f={f} set={set} />} />
    </>
  );
}
