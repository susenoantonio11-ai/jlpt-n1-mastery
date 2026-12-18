"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronRight,
  Layers,
  Loader2,
  Pencil,
  Play,
  RefreshCw,
  Send,
  Timer,
  Trash2,
  Undo2,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError } from "@/lib/api";
import {
  CHOUKAI_ADMIN,
  choukaiAdminPath,
  clock,
  clockPrecise,
  examSchema,
  kanjiNumber,
  OPTION_LABELS,
  questionLabel,
  parseClock,
  questionSchema,
  type ChoukaiExam,
  type ChoukaiQuestion,
} from "@/lib/choukai-schemas";
import { folderOptionSchema, mediaUrl, type FolderOption } from "@/lib/media-schemas";
import { useI18n } from "@/lib/i18n/auth-i18n";
import { cn } from "@/lib/utils";
import { AttemptHistory } from "./attempt-history";
import { KeySheet, ProcessingCard } from "./key-sheet";
import { StatusBadge } from "./status-badge";

/** Detail materi: tahap pemrosesan, anomali, tinjauan manual per soal, publish, dan pintu ke dua mode. */
export function ChoukaiDetail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { t } = useI18n();
  const [exam, setExam] = useState<ChoukaiExam | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [folders, setFolders] = useState<FolderOption[]>([]);
  const [folderId, setFolderId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const stopAt = useRef<number | null>(null);

  const load = useCallback(() => {
    api(`/choukai/exams/${id}`, examSchema).then(setExam)
      .catch((e) => setError(e instanceof ApiError ? e.message : t("choukai.loadFailed")));
  }, [id, t]);
  useEffect(load, [load]);
  useEffect(() => {
    api("/media/folders", folderOptionSchema.array()).then(setFolders).catch(() => setFolders([]));
  }, []);
  const chosenFolder = folderId ?? exam?.question_bank_folder_id ?? "";

  const preview = (start: number | null, end: number | null) => {
    const el = audioRef.current;
    if (!el || start == null) return;
    stopAt.current = end;
    el.currentTime = start;
    void el.play().catch(() => undefined);
  };

  const action = async (name: string, path: string, method = "POST", body?: unknown) => {
    setBusy(name);
    try {
      if (method === "DELETE") {
        await api(path, null, { method });
        toast.success(t("choukai.deleted"));
        router.push(CHOUKAI_ADMIN);
        return;
      }
      setExam(await api(path, examSchema, { method, body }));
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : t("choukai.actionFailed"));
    } finally {
      setBusy(null);
    }
  };

  const stages = useMemo(() => {
    if (!exam) return [];
    const missing = exam.total_questions - exam.detected_questions;
    return [
      { label: t("choukai.stageStorage"), ok: true },
      { label: t("choukai.stageTranscript"), ok: !!exam.transcript_id },
      { label: t("choukai.stageMondai"), ok: exam.sections.every((s) => s.status === "detected") },
      { label: t("choukai.stageTimestamps"), ok: missing === 0 },
      { label: t("choukai.stageValidation"), ok: exam.review_count === 0 },
      { label: t(`choukai.status.${exam.status}`), ok: exam.status !== "needs_review" },
    ];
  }, [exam, t]);

  if (error) return <Alert variant="destructive" className="max-w-xl"><AlertDescription>{error}</AlertDescription></Alert>;
  if (!exam) return <Skeleton className="h-96 w-full" />;
  const locked = exam.status === "published";
  const processing = exam.status === "processing" || exam.status === "failed";

  return (
    <div className="manabi-glass manabi-omatsuri relative" data-testid="choukai-detail">
      <SceneBackdrop theme="fuji-temple" />
      <audio ref={audioRef} preload="metadata" src={mediaUrl(exam.media_id)} className="hidden"
        onTimeUpdate={(e) => {
          if (stopAt.current != null && e.currentTarget.currentTime >= stopAt.current) {
            e.currentTarget.pause();
            stopAt.current = null;
          }
        }} />
      <div className="bg-card/85 mb-5 rounded-3xl border p-4 shadow-sm backdrop-blur sm:p-5 [&>div]:mb-0">
      <nav className="text-muted-foreground mb-3 flex items-center gap-1 text-sm">
        <Link href="/resources/content-studio" className="hover:underline">Content Studio</Link> <ChevronRight className="size-3" />
        <Link href={CHOUKAI_ADMIN} className="hover:underline">Choukai</Link> <ChevronRight className="size-3" />
        <span>{exam.title}</span>
      </nav>
      <PageHeader title={exam.title}
        description={`${t("choukai.detectedOf", { n: exam.detected_questions, total: exam.total_questions })} · ${clock(exam.total_duration)}`}
        actions={<>
          <StatusBadge status={exam.status} />
          <Button variant="secondary" asChild data-testid="open-studio">
            <Link href={choukaiAdminPath(id, true)}><Layers className="size-4" /> Choukai Studio</Link>
          </Button>
          {exam.status === "processing" || exam.status === "failed" ? (
            <Button variant="outline" disabled><BookOpen className="size-4" /> Learning Mode</Button>
          ) : (
            <Button variant="outline" asChild><Link href={`/practice/choukai/${id}/learn`}><BookOpen className="size-4" /> Learning Mode</Link></Button>
          )}
          {exam.status !== "ready" && exam.status !== "published" ? (
            <Button disabled title={t("choukai.examNeedsReview")}><Timer className="size-4" /> Exam Mode</Button>
          ) : (
            <Button asChild><Link href={`/practice/choukai/${id}/exam`}><Timer className="size-4" /> Exam Mode</Link></Button>
          )}
        </>} />
      </div>

      {processing && (
        <ProcessingCard exam={exam} busy={busy === "retry"}
          onRetry={() => void action("retry", `/choukai/exams/${id}/retry`)} onRefresh={load} />
      )}
      {!processing && <AttemptHistory examId={id} />}
      {!processing && <KeySheet exam={exam} onSaved={setExam} />}

      <Card className="mb-4"><CardContent className="grid gap-2 p-4 sm:grid-cols-3 lg:grid-cols-6">
        {stages.map((s) => (
          <div key={s.label} className={cn("flex items-center gap-2 rounded-xl border px-3 py-2 text-sm",
            s.ok ? "border-emerald-200 bg-emerald-50/70 dark:bg-emerald-950/30" : "border-amber-200 bg-amber-50/70 dark:bg-amber-950/30")}>
            {s.ok ? <Check className="size-4 text-emerald-600" /> : <AlertTriangle className="size-4 text-amber-600" />}
            {s.label}
          </div>
        ))}
      </CardContent></Card>

      {exam.anomalies.length > 0 && (
        <Alert className="mb-4">
          <AlertTriangle className="size-4" />
          <AlertTitle>{t("choukai.anomalies", { n: exam.anomalies.length })}</AlertTitle>
          <AlertDescription>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {exam.anomalies.slice(0, 12).map((a, i) => (
                <li key={i}>{a.time != null && <span className="tabular-nums">[{clock(a.time)}] </span>}{a.message}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <div className="mb-4 flex flex-wrap gap-2">
        {locked ? (
          <Button variant="outline" disabled={!!busy} onClick={() => action("unpublish", `/choukai/exams/${id}/unpublish`)}>
            <Undo2 className="size-4" /> {t("choukai.unpublish")}
          </Button>
        ) : (
          <>
            <label className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">{t("choukai.publishFolder")}</span>
              <NativeSelect value={chosenFolder} onChange={(e) => setFolderId(e.target.value)} data-testid="publish-folder"
                className="max-w-64">
                <option value="">{t("choukai.publishFolderNone")}</option>
                {folders.map((f) => <option key={f.id} value={f.id}>{f.path ?? f.name}</option>)}
              </NativeSelect>
            </label>
            <Button disabled={!!busy || exam.status !== "ready"} onClick={() => action("publish", `/choukai/exams/${id}/publish`,
              "POST", { question_bank_folder_id: chosenFolder || null })}>
              {busy === "publish" ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} {t("choukai.publish")}
            </Button>
            {exam.status === "needs_review" && exam.review_count > 0 && (
              <Button variant="secondary" disabled={!!busy} data-testid="accept-review" onClick={() => {
                if (window.confirm(t("choukai.confirmAcceptAll"))) void action("accept", `/choukai/exams/${id}/accept-review`);
              }}>
                <Check className="size-4" /> {t("choukai.acceptAll")}
              </Button>
            )}
            <Button variant="outline" disabled={!!busy} onClick={() => {
              if (window.confirm(t("choukai.confirmRedetect"))) void action("detect", `/choukai/exams/${id}/detect`, "POST", {});
            }}>
              <RefreshCw className={cn("size-4", busy === "detect" && "animate-spin")} /> {t("choukai.redetect")}
            </Button>
          </>
        )}
        <p className="text-muted-foreground w-full text-xs" data-testid="bank-status">
          {locked
            ? t("choukai.inBank", { n: exam.question_bank_count, keyed: exam.question_bank_keyed })
            : t("choukai.publishHint")}
        </p>
        <Button variant="ghost" className="text-destructive" disabled={!!busy} onClick={() => {
          if (window.confirm(t("choukai.confirmDelete"))) void action("delete", `/choukai/exams/${id}`, "DELETE");
        }}>
          <Trash2 className="size-4" /> {t("choukai.delete")}
        </Button>
      </div>

      <div className="space-y-4">
        {exam.sections.map((s) => (
          <Card key={s.id}>
            <CardHeader className="pb-2">
              <CardTitle className="flex flex-wrap items-center gap-2 font-serif">
                Mondai {s.mondai_number} — 問題{kanjiNumber(s.mondai_number)}
                <span className="text-muted-foreground font-sans text-sm font-normal">
                  {clock(s.start_time)}–{clock(s.end_time)} · {s.questions.filter((q) => q.status !== "missing").length}/{s.question_count}
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5">
              {s.questions.map((q) => (
                <QuestionRow key={q.id} q={q} locked={locked} editing={editing === q.id}
                  onEdit={() => setEditing(editing === q.id ? null : q.id)} onPreview={preview}
                  onSaved={() => { setEditing(null); load(); }} />
              ))}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

function QuestionRow({ q, locked, editing, onEdit, onPreview, onSaved }: {
  q: ChoukaiQuestion; locked: boolean; editing: boolean; onEdit: () => void;
  onPreview: (start: number | null, end: number | null) => void; onSaved: () => void;
}) {
  const { t } = useI18n();
  const flagged = q.status === "missing" || q.needs_review;
  return (
    <div className={cn("rounded-xl border px-3 py-2", flagged && "border-amber-300 bg-amber-50/60 dark:bg-amber-950/20")}
      data-testid={`row-${q.question_number}${q.sub_number ? `-${q.sub_number}` : ""}`}>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="w-20 font-semibold">{questionLabel(q)}</span>
        <span className="text-muted-foreground w-32 tabular-nums">
          {q.status === "missing" ? t("choukai.missing") : `${clock(q.audio_start)}–${clock(q.audio_end)}`}
        </span>
        <span className="text-muted-foreground w-24 text-xs">
          {q.status === "corrected" ? t("choukai.corrected") : `${Math.round(q.overall_confidence * 100)}%`}
        </span>
        <span className="text-xs">
          {q.correct_option ? `${t("choukai.key")}: ${OPTION_LABELS[q.correct_option - 1]}` : t("choukai.noKeyShort")}
        </span>
        {flagged && <span className="text-xs font-medium text-amber-700 dark:text-amber-300">{t("choukai.needsReview")}</span>}
        <div className="ml-auto flex gap-1">
          <Button size="sm" variant="ghost" disabled={q.audio_start == null} onClick={() => onPreview(q.audio_start, q.audio_end)}
            aria-label={t("choukai.play")}><Play className="size-4" /></Button>
          {!locked && <Button size="sm" variant="ghost" onClick={onEdit} aria-label={t("choukai.edit")}><Pencil className="size-4" /></Button>}
        </div>
      </div>
      {editing && <QuestionEditor q={q} onPreview={onPreview} onSaved={onSaved} />}
    </div>
  );
}

function QuestionEditor({ q, onPreview, onSaved }: {
  q: ChoukaiQuestion; onPreview: (s: number | null, e: number | null) => void; onSaved: () => void;
}) {
  const { t } = useI18n();
  const initialStart = q.audio_start != null ? clockPrecise(q.audio_start) : "";
  const initialEnd = q.audio_end != null ? clockPrecise(q.audio_end) : "";
  const [start, setStart] = useState(initialStart);
  const [end, setEnd] = useState(initialEnd);
  const [options, setOptions] = useState(String(q.option_count));
  const [correct, setCorrect] = useState(q.correct_option ? String(q.correct_option) : "");
  const [source, setSource] = useState<"verified" | "ai_suggested">(
    q.answer_source === "verified" ? "verified" : "ai_suggested",
  );
  const [explanation, setExplanation] = useState(q.explanation ?? "");
  const [saving, setSaving] = useState(false);

  const s = parseClock(start);
  const e = parseClock(end);
  const clipOk = (start === "" && end === "") || (Number.isFinite(s) && Number.isFinite(e) && e > s);

  const save = async () => {
    setSaving(true);
    try {
      await api(`/choukai/questions/${q.id}`, questionSchema, {
        method: "PATCH",
        body: {
          // Batas klip hanya dikirim bila diubah, supaya pembulatan tampilan tidak menggeser klip
          ...(start !== "" && (start !== initialStart || end !== initialEnd) ? { audio_start: s, audio_end: e } : {}),
          option_count: Number(options),
          correct_option: correct ? Number(correct) : null,
          answer_source: correct ? source : "unavailable",
          explanation: explanation.trim() || null,
        },
      });
      toast.success(t("choukai.saved"));
      onSaved();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t("choukai.actionFailed"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-3 grid gap-3 border-t pt-3 sm:grid-cols-2">
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs">{t("choukai.clipStart")}
          <Input value={start} onChange={(ev) => setStart(ev.target.value)} placeholder="12:34.5" />
        </label>
        <label className="text-xs">{t("choukai.clipEnd")}
          <Input value={end} onChange={(ev) => setEnd(ev.target.value)} placeholder="13:40" />
        </label>
        <Button type="button" size="sm" variant="outline" className="col-span-2" disabled={!clipOk || start === ""}
          onClick={() => onPreview(s, e)}><Play className="size-4" /> {t("choukai.previewClip")}</Button>
        {!clipOk && <p className="text-destructive col-span-2 text-xs">{t("choukai.clipInvalid")}</p>}
      </div>
      <div className="grid grid-cols-3 gap-2">
        <label className="text-xs">{t("choukai.optionCount")}
          <NativeSelect value={options} onChange={(ev) => setOptions(ev.target.value)}>
            {[2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
          </NativeSelect>
        </label>
        <label className="text-xs">{t("choukai.key")}
          <NativeSelect value={correct} onChange={(ev) => setCorrect(ev.target.value)}>
            <option value="">–</option>
            {Array.from({ length: Number(options) }, (_, k) => k + 1).map((n) => (
              <option key={n} value={n}>{OPTION_LABELS[n - 1]}</option>
            ))}
          </NativeSelect>
        </label>
        <label className="text-xs">{t("choukai.keySource")}
          <NativeSelect value={source} disabled={!correct} onChange={(ev) => setSource(ev.target.value as typeof source)}>
            <option value="verified">{t("choukai.sourceVerified")}</option>
            <option value="ai_suggested">{t("choukai.sourceAi")}</option>
          </NativeSelect>
        </label>
        <label className="col-span-3 text-xs">{t("choukai.tabExplanation")}
          <Textarea rows={2} value={explanation} onChange={(ev) => setExplanation(ev.target.value)} />
        </label>
      </div>
      <div className="sm:col-span-2">
        <Button size="sm" disabled={!clipOk || saving} onClick={save}>
          {saving && <Loader2 className="size-4 animate-spin" />} {t("choukai.saveReviewed")}
        </Button>
      </div>
    </div>
  );
}
