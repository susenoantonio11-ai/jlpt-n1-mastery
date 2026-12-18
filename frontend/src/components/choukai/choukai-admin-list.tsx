"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowLeft, CheckCircle2, ExternalLink, Headphones, Layers } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { choukaiAdminPath, clock, examSummarySchema, type ChoukaiExamSummary } from "@/lib/choukai-schemas";
import { useI18n } from "@/lib/i18n/auth-i18n";
import { ProcessingText } from "./processing-text";
import { StatusBadge } from "./status-badge";

/**
 * Content Studio → Choukai (admin). Semua struktur listening: proses transkripsi di AI Worker, review Mondai/soal,
 * lalu tautan ke item Content Studio untuk Save ke Question Bank. Tidak ada upload di sini: audio diimpor lewat
 * Content Studio.
 */
export function ChoukaiAdminList() {
  const { t } = useI18n();
  const [exams, setExams] = useState<ChoukaiExamSummary[] | null>(null);

  useEffect(() => {
    // Audio choukai utuh lama yang belum punya struktur ikut didaftarkan (idempotent)
    api("/choukai/enroll", examSummarySchema.array(), { method: "POST" })
      .catch(() => api("/choukai/exams", examSummarySchema.array()))
      .then(setExams)
      .catch(() => setExams([]));
  }, []);

  const processing = exams?.some((e) => e.status === "processing") ?? false;
  useEffect(() => {
    if (!processing) return;
    const timer = setInterval(() => {
      api("/choukai/exams", examSummarySchema.array()).then(setExams).catch(() => undefined);
    }, 15000);
    return () => clearInterval(timer);
  }, [processing]);

  return (
    <div className="manabi-glass manabi-omatsuri relative" data-testid="choukai-admin">
      <SceneBackdrop theme="fuji-temple" />
      <div className="bg-card/85 mb-5 rounded-3xl border p-4 shadow-sm backdrop-blur sm:p-5 [&>div]:mb-0">
        <Link href="/resources/content-studio" className="text-primary mb-2 inline-flex items-center gap-1 text-sm font-medium hover:underline">
          <ArrowLeft className="size-4" aria-hidden /> Content Studio
        </Link>
        <PageHeader accent title={<>Choukai 聴解 · Content Studio</>} description={t("lst.adminDesc")} />
        <ol className="text-muted-foreground mt-3 grid gap-1 text-xs sm:grid-cols-4">
          {(["flow1", "flow2", "flow3", "flow4"] as const).map((k, i) => (
            <li key={k} className="bg-muted/50 rounded-xl px-3 py-2">
              <span className="text-primary font-semibold">{i + 1}.</span> {t(`lst.${k}`)}
            </li>
          ))}
        </ol>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t("lst.adminList")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {exams == null && <Skeleton className="h-24 w-full" />}
          {exams?.length === 0 && (
            <p className="text-muted-foreground text-sm">
              {t("lst.adminEmpty")}{" "}
              <Link href="/resources/content-studio" className="text-primary underline">Content Studio</Link>
            </p>
          )}
          {exams?.map((e) => (
            <div key={e.id} className="flex flex-wrap items-center gap-3 rounded-xl border p-3" data-testid="choukai-admin-row">
              <div className="bg-primary/10 text-primary grid size-10 place-items-center rounded-xl"><Headphones className="size-5" /></div>
              <div className="min-w-0 flex-1">
                <Link href={choukaiAdminPath(e.id)} className="font-medium hover:underline">{e.title}</Link>
                <p className="text-muted-foreground text-xs">
                  {e.status === "processing" || e.status === "failed"
                    ? t("choukai.autoFromUpload")
                    : `${t("choukai.detectedOf", { n: e.detected_questions, total: e.total_questions })} · ${clock(e.total_duration)}`}
                  {e.review_count > 0 && ` · ${t("choukai.reviewCount", { n: e.review_count })}`}
                  {e.question_bank_count > 0 && ` · ${t("lst.inBank", { n: e.question_bank_count, keyed: e.question_bank_keyed })}`}
                </p>
                {(e.status === "processing" || e.status === "failed") && (
                  <p className="text-xs text-violet-700 dark:text-violet-300">
                    <ProcessingText e={e} />
                  </p>
                )}
                {e.learner_published && (
                  <p className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="size-3" aria-hidden /> {t("lst.liveForLearners")}
                  </p>
                )}
              </div>
              <StatusBadge status={e.status} />
              <div className="flex flex-wrap gap-1">
                <Button size="sm" variant="outline" asChild>
                  <Link href={choukaiAdminPath(e.id)}>{t("choukai.review")}</Link>
                </Button>
                <Button size="sm" variant="ghost" asChild>
                  <Link href={choukaiAdminPath(e.id, true)}><Layers className="size-4" /> Editor</Link>
                </Button>
                {e.material_id && (
                  <Button size="sm" asChild>
                    <Link href={`/resources/content-studio/${e.material_id}`}><ExternalLink className="size-4" /> {t("lst.openItem")}</Link>
                  </Button>
                )}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
