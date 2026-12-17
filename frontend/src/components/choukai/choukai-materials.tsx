"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { BookOpen, ChevronRight, Headphones, Loader2, Plus, Timer } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api";
import {
  clock,
  examSchema,
  examSummarySchema,
  templateSchema,
  type ChoukaiExamSummary,
  type ChoukaiTemplate,
} from "@/lib/choukai-schemas";
import { assetSchema, type MediaAsset } from "@/lib/media-schemas";
import { useI18n } from "@/lib/i18n/auth-i18n";
import { StatusBadge } from "./status-badge";

/** Daftar materi Choukai + membuat materi baru dari audio Media Library yang sudah ditranskripsi. */
export function ChoukaiMaterials() {
  const { t } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const [exams, setExams] = useState<ChoukaiExamSummary[] | null>(null);
  const [templates, setTemplates] = useState<ChoukaiTemplate[]>([]);
  const [audios, setAudios] = useState<MediaAsset[]>([]);
  const [mediaId, setMediaId] = useState(params.get("media") ?? "");
  const [templateId, setTemplateId] = useState("");
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);

  // Audio choukai utuh yang belum jadi materi langsung didaftarkan (transkripsi -> deteksi -> Question Bank)
  useEffect(() => {
    api("/choukai/enroll", examSummarySchema.array(), { method: "POST" })
      .catch(() => api("/choukai/exams", examSummarySchema.array()))
      .then(setExams)
      .catch(() => setExams([]));
    api("/choukai/templates", templateSchema.array()).then((ts) => {
      setTemplates(ts);
      setTemplateId((cur) => cur || ts[0]?.id || "");
    }).catch(() => setTemplates([]));
    api("/media/assets?kind=audio&limit=100", assetSchema.array()).then(setAudios).catch(() => setAudios([]));
  }, []);

  // Selama ada materi yang diproses, status diperbarui berkala (berhenti saat semuanya selesai)
  const processing = exams?.some((e) => e.status === "processing") ?? false;
  useEffect(() => {
    if (!processing) return;
    const timer = setInterval(() => {
      api("/choukai/exams", examSummarySchema.array()).then(setExams).catch(() => undefined);
    }, 15000);
    return () => clearInterval(timer);
  }, [processing]);

  const used = new Set(exams?.map((e) => e.media_id));
  const available = audios.filter((a) => !used.has(a.id));
  const tpl = templates.find((x) => x.id === templateId);

  const create = async () => {
    setCreating(true);
    setError(null);
    try {
      const exam = await api("/choukai/exams", examSchema, {
        method: "POST",
        body: { media_id: mediaId, template_id: templateId, title: title.trim() || undefined },
      });
      toast.success(exam.status === "processing" ? t("choukai.createdProcessing")
        : t("choukai.created", { n: exam.detected_questions, total: exam.total_questions }));
      router.push(`/practice/choukai/${exam.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? { code: e.code, message: e.message } : { code: "error", message: t("choukai.createFailed") });
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="manabi-glass manabi-omatsuri relative" data-testid="choukai-materials">
      <SceneBackdrop theme="fuji-temple" />
      <div className="bg-card/85 mb-5 rounded-3xl border p-4 shadow-sm backdrop-blur sm:p-5 [&>div]:mb-0">
        <PageHeader accent title={<>Choukai 聴解</>} description={t("choukai.listDesc")} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <Card>
          <CardHeader><CardTitle>{t("choukai.materials")}</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {exams == null && <Skeleton className="h-24 w-full" />}
            {exams?.length === 0 && <p className="text-muted-foreground text-sm">{t("choukai.emptyList")}</p>}
            {exams?.map((e) => (
              <div key={e.id} className="flex flex-wrap items-center gap-3 rounded-xl border p-3" data-testid="choukai-row">
                <div className="bg-primary/10 text-primary grid size-10 place-items-center rounded-xl"><Headphones className="size-5" /></div>
                <div className="min-w-0 flex-1">
                  <Link href={`/practice/choukai/${e.id}`} className="font-medium hover:underline">{e.title}</Link>
                  <p className="text-muted-foreground text-xs">
                    {e.status === "processing" || e.status === "failed"
                      ? t("choukai.autoFromUpload")
                      : `${t("choukai.detectedOf", { n: e.detected_questions, total: e.total_questions })} · ${clock(e.total_duration)}`}
                    {e.review_count > 0 && ` · ${t("choukai.reviewCount", { n: e.review_count })}`}
                  </p>
                  {(e.status === "processing" || e.status === "failed") && (
                    <p className="text-xs text-violet-700 dark:text-violet-300" data-testid="choukai-processing">
                      <ProcessingText e={e} />
                    </p>
                  )}
                  {(e.exam_attempts > 0 || e.exam_in_progress || e.learning_in_progress) && (
                    <p className="text-xs" data-testid="choukai-progress">
                      {e.exam_attempts > 0 && (
                        <span className="text-primary font-medium">
                          {t("choukai.progressExams", {
                            n: e.exam_attempts,
                            last: e.last_exam_accuracy == null ? "–" : `${Math.round(e.last_exam_accuracy * 100)}%`,
                            best: e.best_exam_accuracy == null ? "–" : `${Math.round(e.best_exam_accuracy * 100)}%`,
                          })}
                        </span>
                      )}
                      {e.exam_in_progress && <span className="text-amber-600"> · {t("choukai.examInProgress")}</span>}
                      {e.learning_in_progress && <span className="text-muted-foreground"> · {t("choukai.learningInProgress")}</span>}
                    </p>
                  )}
                </div>
                <StatusBadge status={e.status} />
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" asChild>
                    <Link href={`/practice/choukai/${e.id}/studio`} data-testid={`studio-link-${e.id}`}>Studio</Link>
                  </Button>
                  {e.status === "processing" || e.status === "failed" ? (
                    <Button size="sm" variant="secondary" asChild>
                      <Link href={`/practice/choukai/${e.id}`}>{t("choukai.viewProgress")}</Link>
                    </Button>
                  ) : (
                  <>
                  <Button size="sm" variant="outline" asChild>
                    <Link href={`/practice/choukai/${e.id}/learn`}><BookOpen className="size-4" /> Learning</Link>
                  </Button>
                  {e.status === "needs_review" ? (
                    <Button size="sm" variant="secondary" asChild>
                      <Link href={`/practice/choukai/${e.id}`}>{t("choukai.review")}</Link>
                    </Button>
                  ) : (
                    <Button size="sm" asChild>
                      <Link href={`/practice/choukai/${e.id}/exam`}><Timer className="size-4" /> {e.exam_in_progress ? t("choukai.resume") : "Exam"}</Link>
                    </Button>
                  )}
                  </>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><Plus className="size-4" /> {t("choukai.newMaterial")}</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <p className="text-muted-foreground text-sm">{t("choukai.newHint")}</p>
            <div className="space-y-1.5">
              <Label htmlFor="ck-audio">{t("choukai.audio")}</Label>
              <NativeSelect id="ck-audio" value={mediaId} onChange={(e) => setMediaId(e.target.value)}>
                <option value="">{t("choukai.chooseAudio")}</option>
                {available.map((a) => (
                  <option key={a.id} value={a.id}>{a.title}{a.duration_seconds ? ` (${clock(a.duration_seconds)})` : ""}</option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ck-template">{t("choukai.template")}</Label>
              <NativeSelect id="ck-template" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                {templates.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
              </NativeSelect>
              {tpl && (
                <p className="text-muted-foreground text-xs">
                  {tpl.sections.map((s) => `Mondai ${s.mondai}: ${s.question_count}`).join(" · ")} = {tpl.total_questions}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ck-title">{t("choukai.titleOptional")}</Label>
              <Input id="ck-title" value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} />
            </div>
            {error && (
              <Alert variant="destructive"><AlertDescription>
                {error.message}{" "}
                {error.code === "transcript_required" && (
                  <Link href="/media" className="underline">{t("choukai.openMedia")} <ChevronRight className="inline size-3" /></Link>
                )}
              </AlertDescription></Alert>
            )}
            <Button className="w-full" disabled={!mediaId || !templateId || creating} onClick={create} data-testid="choukai-create">
              {creating && <Loader2 className="size-4 animate-spin" />} {t("choukai.detect")}
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

/** Tahap pemrosesan otomatis dalam kalimat: transkripsi berjalan, menunggu worker, atau gagal. */
export function ProcessingText({ e }: { e: ChoukaiExamSummary }) {
  const { t } = useI18n();
  if (e.status === "failed" || e.processing_stage === "failed" || e.processing_stage === "cancelled")
    return <>{t("choukai.processingFailed")}{e.processing_message ? ` (${e.processing_message})` : ""}</>;
  if (e.processing_stage === "queued") return <>{t("choukai.processingQueued")}</>;
  return (
    <>
      <Loader2 className="mr-1 inline size-3 animate-spin" />
      {t("choukai.processingRunning", { pct: e.processing_progress ?? 0 })}
      {e.processing_message ? ` · ${e.processing_message}` : ""}
    </>
  );
}
