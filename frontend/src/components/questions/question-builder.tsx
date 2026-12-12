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

export function QuestionBuilder({ edit = false }: { edit?: boolean }) {
  return edit ? <EditLoader /> : <NewQuestion />;
}

function NewQuestion() {
  return (
    <>
      <PageHeader title="Manual Question Builder" description="Buat soal sendiri. Kunci jawaban yang kamu isi dicatat sebagai diverifikasi user." />
      <QuestionForm aiSlot={(f, set) => <AIAssistant f={f} set={set} />} />
    </>
  );
}

function EditLoader() {
  const { id } = useParams<{ id: string }>();
  const [q, setQ] = useState<QuestionDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api(`/questions/${id}`, questionDetailSchema)
      .then(setQ)
      .catch((e) => setErr(e instanceof Error ? e.message : "Gagal memuat"));
  }, [id]);
  if (err)
    return (
      <Alert variant="destructive">
        <AlertDescription>{err}</AlertDescription>
      </Alert>
    );
  if (!q) return <Skeleton className="h-96 w-full" />;
  if (!q.is_own)
    return (
      <Alert>
        <AlertDescription>Soal contoh sistem tidak bisa diedit. Duplikat dulu dari halaman detail.</AlertDescription>
      </Alert>
    );
  return (
    <>
      <PageHeader title={`Edit ${q.code}`} description="Setiap simpan membuat revisi baru di riwayat soal." />
      <QuestionForm initial={q} aiSlot={(f, set) => <AIAssistant f={f} set={set} />} />
    </>
  );
}
