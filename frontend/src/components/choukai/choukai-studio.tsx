"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  Eye,
  FileText,
  Headphones,
  Layers,
  ListChecks,
  Loader2,
  Play,
  Save,
  ScanSearch,
  Search,
  Send,
  Sparkles,
  Upload,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError } from "@/lib/api";
import {
  clock,
  examSchema,
  pdfExtractionSchema,
  questionLabel,
  questionSchema,
  type ChoukaiExam,
  type ChoukaiQuestion,
  type FormType,
  type KeyStatus,
  type PdfExtraction,
} from "@/lib/choukai-schemas";
import { meSchema, uploadDocument } from "@/lib/document-upload";
import { documentSchema, importConfigSchema, type ImportDocument } from "@/lib/import-schemas";
import { mediaUrl } from "@/lib/media-schemas";
import { useI18n } from "@/lib/i18n/auth-i18n";
import { cn } from "@/lib/utils";
import { StatusBadge } from "./status-badge";

type Draft = {
  instruction: string;
  question_text: string;
  form_type: FormType;
  option_count: number;
  options: string[];
  correct_option: number | null;
  key_status: KeyStatus;
  explanation: string;
};

const LOW_CONF = 0.85;

function toDraft(q: ChoukaiQuestion): Draft {
  const n = q.option_count;
  return {
    instruction: q.instruction ?? "",
    question_text: q.question_text ?? "",
    form_type: q.form_type,
    option_count: n,
    options: Array.from({ length: n }, (_, i) => q.options.find((o) => o.position === i + 1)?.text ?? ""),
    correct_option: q.correct_option,
    key_status: q.key_status,
    explanation: q.explanation ?? "",
  };
}

function sameDraft(a: Draft, b: Draft) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Pertanyaan yang perlu dilihat lagi: kunci belum pasti, teks OCR ber-confidence rendah, atau klip belum beres. */
function flagged(q: ChoukaiQuestion) {
  return (
    q.needs_review ||
    q.status === "missing" ||
    q.key_status === "missing" ||
    q.key_status === "uncertain" ||
    (q.extraction_confidence != null && q.extraction_confidence < LOW_CONF)
  );
}

/**
 * Choukai Studio: satu halaman kerja untuk satu materi. Kartu kiri = deteksi audio (Mondai, nomor, rentang waktu),
 * kartu kanan = deteksi file soal PDF (instruksi, pilihan, kunci). Hasil keduanya bertemu di editor per soal
 * berdasarkan Mondai + nomor, bisa diedit (teks panjang), lalu dipublikasikan ke Question Bank.
 */
export function ChoukaiStudio() {
  const { id } = useParams<{ id: string }>();
  const { t } = useI18n();
  const [exam, setExam] = useState<ChoukaiExam | null>(null);
  const [ext, setExt] = useState<PdfExtraction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mondai, setMondai] = useState<number | null>(null);
  const [qid, setQid] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ key: string; draft: Draft } | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const stopAt = useRef<number | null>(null);

  const loadExam = useCallback(
    () =>
      api(`/choukai/exams/${id}`, examSchema)
        .then(setExam)
        .catch((e) => setError(e instanceof ApiError ? e.message : t("choukai.loadFailed"))),
    [id, t],
  );
  const loadPdf = useCallback(
    () =>
      api(`/choukai/exams/${id}/pdf`, pdfExtractionSchema.nullable())
        .then(setExt)
        .catch(() => setExt(null)),
    [id],
  );
  useEffect(() => {
    void loadExam();
    void loadPdf();
  }, [loadExam, loadPdf]);

  // Status ekstraksi PDF dibaca dari server (tahap nyata), berhenti begitu selesai/gagal
  const running = ext?.status === "queued" || ext?.status === "processing";
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(async () => {
      try {
        const next = await api(`/choukai/exams/${id}/pdf`, pdfExtractionSchema.nullable());
        setExt(next);
        if (next && (next.status === "completed" || next.status === "failed")) {
          await loadExam();
          if (next.status === "completed") toast.success(t("studio.pdfDone"));
        }
      } catch {
        /* coba lagi pada tick berikutnya */
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [running, id, loadExam, t]);

  const sections = useMemo(() => exam?.sections ?? [], [exam]);
  const activeMondai = mondai ?? sections[0]?.mondai_number ?? null;
  const section = sections.find((s) => s.mondai_number === activeMondai);
  const all = sections.flatMap((s) => s.questions.map((q) => ({ s, q })));
  const current = all.find((x) => x.q.id === qid) ?? (section ? { s: section, q: section.questions[0] } : null);
  const q = current?.q ?? null;
  const base = q ? toDraft(q) : null;
  // Draf edit terikat pada versi soal dari server: begitu server mengirim versi baru (setelah simpan), draf ikut baru
  const baseKey = q && base ? `${q.id}:${JSON.stringify(base)}` : "";
  const draft = edit && edit.key === baseKey ? edit.draft : base;
  const setDraft = (d: Draft) => setEdit({ key: baseKey, draft: d });
  const dirty = !!draft && !!base && !sameDraft(draft, base);

  const save = async (): Promise<boolean> => {
    if (!q || !draft || !base || sameDraft(draft, base)) return true;
    setSaving(true);
    try {
      const keyChanged = draft.correct_option !== base.correct_option;
      const body = {
        instruction: draft.instruction,
        question_text: draft.question_text || null,
        explanation: draft.explanation || null,
        form_type: draft.form_type,
        option_count: draft.option_count,
        options: draft.form_type === "descriptive" ? draft.options.map((text) => ({ text })) : [],
        correct_option: draft.correct_option,
        key_status:
          draft.correct_option == null
            ? "missing"
            : keyChanged && draft.key_status === base.key_status
              ? "manually_verified"
              : draft.key_status,
        mark_reviewed: false,
      };
      await api(`/choukai/questions/${q.id}`, questionSchema, { method: "PATCH", body });
      await loadExam();
      toast.success(t("studio.saved"));
      return true;
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : t("choukai.actionFailed"));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const select = async (nextId: string, nextMondai?: number) => {
    if (dirty && !(await save())) return;
    if (nextMondai != null) setMondai(nextMondai);
    setQid(nextId);
  };

  const step = (dir: 1 | -1) => {
    if (!q) return;
    const i = all.findIndex((x) => x.q.id === q.id);
    const next = all[i + dir];
    if (next) void select(next.q.id, next.s.mondai_number);
  };

  const reviewNext = () => {
    const i = q ? all.findIndex((x) => x.q.id === q.id) : -1;
    const order = [...all.slice(i + 1), ...all.slice(0, i + 1)];
    const next = order.find((x) => flagged(x.q));
    if (next) void select(next.q.id, next.s.mondai_number);
    else toast.success(t("studio.nothingToReview"));
  };

  const publish = async () => {
    if (dirty && !(await save())) return;
    setBusy("publish");
    try {
      setExam(await api(`/choukai/exams/${id}/publish`, examSchema, { method: "POST", body: {} }));
      toast.success(t("studio.published"));
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : t("choukai.actionFailed"));
    } finally {
      setBusy(null);
    }
  };

  const redetect = async () => {
    setBusy("redetect");
    try {
      setExam(await api(`/choukai/exams/${id}/detect`, examSchema, { method: "POST", body: {} }));
      toast.success(t("studio.redetected"));
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : t("choukai.actionFailed"));
    } finally {
      setBusy(null);
    }
  };

  const preview = (start: number | null, end: number | null) => {
    const el = audioRef.current;
    if (!el || start == null) return;
    stopAt.current = end;
    el.currentTime = start;
    void el.play().catch(() => undefined);
  };

  if (error) return <Alert variant="destructive" className="max-w-xl"><AlertDescription>{error}</AlertDescription></Alert>;
  if (!exam) return <Skeleton className="h-[640px] w-full" />;
  const totalRows = all.length;
  const keyed = all.filter((x) => x.q.key_status === "verified_pdf" || x.q.key_status === "manually_verified").length;

  return (
    <div className="manabi-glass manabi-omatsuri relative space-y-4" data-testid="choukai-studio">
      <SceneBackdrop theme="fuji-temple" />
      <audio ref={audioRef} preload="metadata" src={mediaUrl(exam.media_id)} className="hidden"
        onTimeUpdate={(e) => {
          if (stopAt.current != null && e.currentTarget.currentTime >= stopAt.current) {
            e.currentTarget.pause();
            stopAt.current = null;
          }
        }} />
      <p className="text-muted-foreground flex items-center gap-1 text-sm">
        <Link href="/practice/choukai" className="hover:underline">Choukai</Link> <ChevronRight className="size-3" />
        <Link href={`/practice/choukai/${id}`} className="hover:underline">{exam.title}</Link>
        <ChevronRight className="size-3" /> Studio
      </p>
      <PageHeader title="Choukai Studio 聴解" description={t("studio.subtitle")} />
      <div className="flex flex-wrap gap-2 text-sm" data-testid="studio-meta">
        <Chip icon={<FileText className="size-4" />} label={t("studio.material")} value={exam.title} />
        <Chip icon={<Layers className="size-4" />} label={t("studio.source")}
          value={ext?.status === "completed" ? t("studio.sourceBoth") : t("studio.sourceAudio")} />
        <Chip icon={<Clock className="size-4" />} label={t("studio.duration")} value={clock(exam.total_duration)} />
        <Chip icon={<ListChecks className="size-4" />} label={t("studio.target")}
          value={t("studio.targetValue", { mondai: sections.length, n: totalRows, keyed })} />
        <StatusBadge status={exam.status} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <AudioCard exam={exam} busy={busy === "redetect"} onRedetect={redetect} />
        <PdfCard examId={id} ext={ext} onStarted={setExt} />
      </div>

      <Card className="rounded-3xl">
        <CardContent className="space-y-4 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-primary flex items-center gap-2 font-serif text-xl font-semibold">
              <ListChecks className="size-5" /> {t("studio.structure")}
            </h2>
            <p className="text-muted-foreground text-xs">{t("studio.oneMaster")}</p>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" role="tablist">
            {sections.map((s) => (
              <button key={s.id} type="button" role="tab" aria-selected={s.mondai_number === activeMondai}
                data-testid={`studio-mondai-${s.mondai_number}`}
                onClick={() => s.questions[0] && void select(s.questions[0].id, s.mondai_number)}
                className={cn("flex items-center justify-center gap-2 rounded-2xl border px-3 py-2 transition",
                  s.mondai_number === activeMondai ? "bg-primary text-primary-foreground border-primary" : "bg-card/70 hover:bg-muted")}>
                <Headphones className="size-5" />
                <span className="text-left leading-tight">
                  <span className="block font-semibold">Mondai {s.mondai_number}</span>
                  <span className="block text-xs opacity-80">{t("studio.nQuestions", { n: s.questions.length })}</span>
                </span>
              </button>
            ))}
          </div>

          {section && q && draft ? (
            <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
              <div className="bg-card/70 rounded-2xl border p-2">
                <p className="text-muted-foreground px-2 py-1 text-sm font-medium">
                  {t("studio.listTitle", { mondai: section.mondai_number, n: section.questions.length })}
                </p>
                <ul className="space-y-1" data-testid="studio-question-list">
                  {section.questions.map((x) => {
                    const ok = !flagged(x);
                    return (
                      <li key={x.id}>
                        <button type="button" onClick={() => void select(x.id)}
                          data-testid={`studio-q-${section.mondai_number}-${x.question_number}${x.sub_number ? `-${x.sub_number}` : ""}`}
                          className={cn("flex w-full items-center justify-between rounded-xl border px-3 py-2 text-sm",
                            x.id === q.id ? "border-primary bg-primary/10 font-semibold" : "hover:bg-muted border-transparent")}>
                          <span>{section.mondai_number} - {x.question_number}{x.sub_number ? ` (質問${x.sub_number})` : ""}</span>
                          {ok ? <CheckCircle2 className="size-4 text-emerald-600" /> :
                            x.key_status === "missing" ? <Circle className="text-muted-foreground size-4" /> :
                              <AlertTriangle className="size-4 text-amber-500" />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
              <QuestionEditor
                mondai={section.mondai_number}
                q={q}
                draft={draft}
                setDraft={setDraft}
                documentId={ext?.document_id ?? null}
                index={all.findIndex((x) => x.q.id === q.id)}
                total={all.length}
                onPrev={() => step(-1)}
                onNext={() => step(1)}
                onPreview={() => preview(q.audio_start, q.audio_end)}
              />
            </div>
          ) : (
            <Alert><AlertDescription>{t("studio.noStructure")}</AlertDescription></Alert>
          )}
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center justify-end gap-2 pb-6">
        {dirty && <span className="text-muted-foreground mr-auto text-sm">{t("studio.unsaved")}</span>}
        <Button variant="outline" asChild><Link href={`/practice/choukai/${id}/learn`}>Learning Mode</Link></Button>
        <Button variant="outline" size="lg" disabled={!dirty || saving} onClick={() => void save()} data-testid="studio-save">
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} {t("studio.saveDraft")}
        </Button>
        <Button variant="outline" size="lg" onClick={reviewNext} data-testid="studio-review">
          <Search className="size-4" /> {t("studio.reviewExtraction")}
        </Button>
        <Button size="lg" onClick={publish} disabled={busy === "publish"} data-testid="studio-publish">
          {busy === "publish" ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          {exam.status === "published" ? t("studio.republish") : t("studio.publish")}
        </Button>
      </div>
    </div>
  );
}

function Chip({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <span className="bg-card/80 inline-flex items-center gap-2 rounded-full border px-3 py-1.5">
      {icon}
      <span className="text-muted-foreground">{label}:</span>
      <span className="font-medium">{value}</span>
    </span>
  );
}

function Stage({ ok, active, label }: { ok: boolean; active?: boolean; label: string }) {
  return (
    <span className="flex items-center gap-1.5 text-xs">
      {ok ? <CheckCircle2 className="size-4 text-emerald-600" /> : active ? <Loader2 className="text-primary size-4 animate-spin" /> :
        <Circle className="text-muted-foreground size-4" />}
      {label}
    </span>
  );
}

function CardTitleRow({ n, title, hint }: { n: number; title: string; hint: string }) {
  return (
    <div className="flex items-start gap-3">
      <span className="bg-primary text-primary-foreground flex size-9 shrink-0 items-center justify-center rounded-xl text-lg font-bold">{n}</span>
      <div>
        <h2 className="text-primary font-serif text-xl font-semibold">{title}</h2>
        <p className="text-muted-foreground text-sm">{hint}</p>
      </div>
    </div>
  );
}

function AudioCard({ exam, busy, onRedetect }: { exam: ChoukaiExam; busy: boolean; onRedetect: () => void }) {
  const { t } = useI18n();
  const missing = exam.total_questions - exam.detected_questions;
  const processing = exam.status === "processing";
  const published = exam.status === "published";
  return (
    <Card className="rounded-3xl" data-testid="studio-audio-card">
      <CardContent className="space-y-4 p-4 sm:p-5">
        <CardTitleRow n={1} title="Detect Audio" hint={t("studio.audioHint")} />
        <div className="grid gap-3 text-sm sm:grid-cols-3">
          <Info label={t("studio.audioFile")} value={exam.title} />
          <Info label={t("studio.duration")} value={clock(exam.total_duration)} />
          <Info label={t("studio.detected")} value={`${exam.detected_questions} / ${exam.total_questions}`} />
        </div>
        <div className="bg-muted/40 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border px-3 py-2">
          <Stage ok label="S3 Storage" />
          <Stage ok={!!exam.transcript_id} active={processing} label={t("studio.stageAsr")} />
          <Stage ok={exam.sections.length > 0 && exam.sections.every((s) => s.status === "detected")}
            active={processing} label={t("studio.stageMondai")} />
          <Stage ok={exam.sections.length > 0 && missing === 0} active={processing} label={t("studio.stageTimestamp")} />
        </div>
        {processing && exam.processing_message && <p className="text-muted-foreground text-sm">{exam.processing_message}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={onRedetect} disabled={busy || processing || published} data-testid="studio-redetect">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />} {t("studio.detectAudio")}
          </Button>
          {published && <span className="text-muted-foreground text-xs">{t("studio.unpublishToRedetect")}</span>}
          <Button variant="ghost" asChild>
            <Link href="/media">{t("studio.openMedia")}</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="truncate font-medium" title={value}>{value}</p>
    </div>
  );
}

function pageRanges(pages: number[]): string {
  if (!pages.length) return "–";
  const out: string[] = [];
  let a = pages[0];
  let b = pages[0];
  for (const p of pages.slice(1)) {
    if (p === b + 1) b = p;
    else {
      out.push(a === b ? `${a}` : `${a}–${b}`);
      a = b = p;
    }
  }
  out.push(a === b ? `${a}` : `${a}–${b}`);
  return out.join(", ");
}

function PdfCard({ examId, ext, onStarted }: { examId: string; ext: PdfExtraction | null; onStarted: (e: PdfExtraction) => void }) {
  const { t } = useI18n();
  const [source, setSource] = useState<"upload" | "library">("upload");
  const [docs, setDocs] = useState<ImportDocument[]>([]);
  const [picked, setDocId] = useState<string>("");
  const [from, setFrom] = useState("1");
  const [to, setTo] = useState("");
  const [listeningOnly, setListeningOnly] = useState(true);
  const [uploading, setUploading] = useState<number | null>(null);
  const [starting, setStarting] = useState(false);
  const [previewPage, setPreviewPage] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const docId = picked || ext?.document_id || "";
  const loadDocs = useCallback(
    () =>
      api("/imports/documents", documentSchema.array())
        .then((list) => setDocs(list.filter((d) => d.mime_type === "application/pdf")))
        .catch(() => setDocs([])),
    [],
  );
  useEffect(() => {
    void loadDocs();
  }, [loadDocs]);

  const chosen = docs.find((d) => d.id === docId);
  const pageCount = chosen?.page_count ?? ext?.page_count ?? null;
  const running = ext?.status === "queued" || ext?.status === "processing";

  const upload = async (file: File) => {
    if (file.type && file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      toast.error(t("studio.pdfOnly"));
      return;
    }
    setUploading(0);
    try {
      const cfg = await api("/imports/config", importConfigSchema);
      const me = cfg.upload_mode === "blob" ? await api("/users/me", meSchema) : null;
      const doc = await uploadDocument(file, cfg.upload_mode, me?.id ?? null, "", (n) => setUploading(n));
      await loadDocs();
      setDocId(doc.id);
      toast.success(t("studio.pdfUploaded"));
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : t("studio.uploadFailed"));
    } finally {
      setUploading(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const start = async () => {
    if (!docId) return;
    setStarting(true);
    try {
      const body = {
        document_id: docId,
        page_from: Math.max(1, Number(from) || 1),
        page_to: to ? Number(to) : null,
        listening_only: listeningOnly,
      };
      onStarted(await api(`/choukai/exams/${examId}/pdf`, pdfExtractionSchema, { method: "POST", body }));
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : t("choukai.actionFailed"));
    } finally {
      setStarting(false);
    }
  };

  const byKind = (kind: string) => (ext?.pages ?? []).filter((p) => p.kind === kind).map((p) => p.page);
  const ocrPages = (ext?.pages ?? []).filter((p) => p.method === "ocr");

  return (
    <Card className="rounded-3xl" data-testid="studio-pdf-card">
      <CardContent className="space-y-4 p-4 sm:p-5">
        <CardTitleRow n={2} title={t("studio.pdfTitle")} hint={t("studio.pdfHint")} />
        <div className="grid grid-cols-2 gap-2">
          {(["upload", "library"] as const).map((k) => (
            <button key={k} type="button" onClick={() => setSource(k)}
              className={cn("flex items-center gap-2 rounded-xl border px-3 py-2 text-sm",
                source === k ? "border-primary bg-primary/10 font-semibold" : "hover:bg-muted")}>
              {k === "upload" ? <Upload className="size-4" /> : <FileText className="size-4" />}
              {k === "upload" ? t("studio.uploadPdf") : t("studio.fromLibrary")}
            </button>
          ))}
        </div>
        {source === "upload" ? (
          <div className="flex flex-wrap items-center gap-2">
            <input ref={fileRef} type="file" accept="application/pdf,.pdf" className="max-w-full text-sm"
              data-testid="studio-pdf-input" disabled={uploading != null}
              onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
            {uploading != null && <span className="text-muted-foreground text-xs">{t("studio.uploading", { n: uploading })}</span>}
          </div>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground text-xs">{t("studio.pdfFile")}</span>
            <NativeSelect value={docId} onChange={(e) => setDocId(e.target.value)} data-testid="studio-pdf-select">
              <option value="">{t("studio.choosePdf")}</option>
              {docs.map((d) => (
                <option key={d.id} value={d.id}>{d.original_filename}{d.page_count ? ` (${d.page_count} hlm)` : ""}</option>
              ))}
            </NativeSelect>
          </label>
          <Button variant="outline" className="self-end" disabled={!docId} onClick={() => setPreviewPage(Number(from) || 1)}>
            <Eye className="size-4" /> {t("studio.preview")}
          </Button>
        </div>
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <label className="space-y-1">
            <span className="text-muted-foreground block text-xs">{t("studio.pages")}</span>
            <span className="flex items-center gap-1">
              <Input className="w-16" inputMode="numeric" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="from" />
              –
              <Input className="w-16" inputMode="numeric" value={to} placeholder={pageCount ? String(pageCount) : ""}
                onChange={(e) => setTo(e.target.value)} aria-label="to" />
            </span>
          </label>
          <label className="flex items-center gap-2 pb-2">
            <Switch checked={listeningOnly} onCheckedChange={setListeningOnly} />
            {t("studio.listeningOnly")}
          </label>
          <Button className="ml-auto" disabled={!docId || running || starting} onClick={start} data-testid="studio-extract">
            {running || starting ? <Loader2 className="size-4 animate-spin" /> : <ScanSearch className="size-4" />}
            {t("studio.extract")}
          </Button>
        </div>

        {ext && (
          <div className="space-y-2 rounded-2xl border p-3 text-sm" data-testid="studio-pdf-status">
            {running && (
              <>
                <p className="flex items-center gap-2"><Loader2 className="size-4 animate-spin" /> {ext.stage}</p>
                <Progress value={ext.progress} />
              </>
            )}
            {ext.status === "failed" && (
              <Alert variant="destructive"><AlertDescription>{ext.error_message}</AlertDescription></Alert>
            )}
            {ext.status === "completed" && (
              <>
                <div className="flex flex-wrap gap-2">
                  <Badge variant="secondary">{t("studio.pagesQuestions", { p: pageRanges(byKind("listening")) })}</Badge>
                  <Badge variant="secondary">{t("studio.pagesKey", { p: pageRanges(byKind("answer_key")) })}</Badge>
                  {byKind("other").length > 0 && (
                    <Badge variant="outline">{t("studio.pagesSkipped", { p: pageRanges(byKind("other")) })}</Badge>
                  )}
                </div>
                <p className="text-muted-foreground text-xs">
                  {t("studio.extractSummary", {
                    items: ext.items,
                    keys: ext.keys,
                    filled: ext.reconcile?.filled ?? 0,
                    keyed: ext.reconcile?.keyed ?? 0,
                  })}
                  {ocrPages.length > 0 &&
                    ` · ${t("studio.ocrNote", {
                      p: pageRanges(ocrPages.map((p) => p.page)),
                      c: Math.round(Math.min(...ocrPages.map((p) => p.confidence ?? 0)) * 100),
                    })}`}
                </p>
                {ext.anomalies.length > 0 && (
                  <details className="rounded-xl border border-amber-300 bg-amber-50/70 p-2 dark:bg-amber-950/30">
                    <summary className="cursor-pointer text-amber-800 dark:text-amber-200">
                      {t("studio.anomalies", { n: ext.anomalies.length })}
                    </summary>
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
                      {ext.anomalies.map((a, i) => <li key={`${a.code}-${i}`}>{a.message}</li>)}
                    </ul>
                  </details>
                )}
              </>
            )}
          </div>
        )}
      </CardContent>
      <PagePreview documentId={docId} page={previewPage} pageCount={pageCount} onChange={setPreviewPage} />
    </Card>
  );
}

function PagePreview({ documentId, page, pageCount, onChange }: {
  documentId: string | null;
  page: number | null;
  pageCount: number | null;
  onChange: (p: number | null) => void;
}) {
  const { t } = useI18n();
  return (
    <Dialog open={page != null && !!documentId} onOpenChange={(o) => !o && onChange(null)}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        <DialogHeader><DialogTitle>{t("studio.previewPage", { n: page ?? 1 })}</DialogTitle></DialogHeader>
        {page != null && documentId && (
          <>
            <div className="flex items-center justify-between gap-2">
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => onChange(page - 1)}>
                <ChevronLeft className="size-4" />
              </Button>
              <span className="text-sm">{page}{pageCount ? ` / ${pageCount}` : ""}</span>
              <Button size="sm" variant="outline" disabled={pageCount != null && page >= pageCount} onClick={() => onChange(page + 1)}>
                <ChevronRight className="size-4" />
              </Button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/v1/choukai/documents/${documentId}/pages/${page}/preview`} alt={t("studio.previewPage", { n: page })}
              className="w-full rounded-lg border bg-white" />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

const KEY_STATUSES: KeyStatus[] = ["verified_pdf", "manually_verified", "uncertain", "missing"];

function QuestionEditor({ mondai, q, draft, setDraft, documentId, index, total, onPrev, onNext, onPreview }: {
  mondai: number;
  q: ChoukaiQuestion;
  draft: Draft;
  setDraft: (d: Draft) => void;
  documentId: string | null;
  index: number;
  total: number;
  onPrev: () => void;
  onNext: () => void;
  onPreview: () => void;
}) {
  const { t } = useI18n();
  const [previewPage, setPreviewPage] = useState<number | null>(null);
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const setCount = (n: number) => {
    const options = Array.from({ length: n }, (_, i) => draft.options[i] ?? "");
    set({ option_count: n, options, correct_option: draft.correct_option && draft.correct_option > n ? null : draft.correct_option });
  };
  const positions = Array.from({ length: draft.option_count }, (_, i) => i + 1);
  const lowConf = q.extraction_confidence != null && q.extraction_confidence < LOW_CONF;

  return (
    <div className="bg-card/70 space-y-4 rounded-2xl border p-4" data-testid="studio-editor">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-primary font-serif text-xl font-semibold">
            Mondai {mondai} – {questionLabel(q)}
          </h3>
          <Button size="sm" variant="outline" disabled={q.audio_start == null} onClick={onPreview} data-testid="studio-play">
            <Play className="size-4" /> {clock(q.audio_start)} – {clock(q.audio_end)}
            {q.audio_start != null && q.audio_end != null && (
              <span className="text-muted-foreground">({clock(q.audio_end - q.audio_start)})</span>
            )}
          </Button>
        </div>
        <div className="flex items-center gap-1">
          <Button size="icon" variant="outline" onClick={onPrev} disabled={index <= 0} aria-label={t("choukai.prev")}>
            <ChevronLeft className="size-4" />
          </Button>
          <span className="bg-muted rounded-full px-3 py-1 text-sm tabular-nums">{index + 1} / {total}</span>
          <Button size="icon" variant="outline" onClick={onNext} disabled={index >= total - 1} aria-label={t("choukai.next")}>
            <ChevronRight className="size-4" />
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground text-xs">{t("studio.formType")}</span>
          <NativeSelect value={draft.form_type} data-testid="studio-form-type"
            onChange={(e) => set({ form_type: e.target.value as FormType })}>
            <option value="descriptive">{t("studio.formDescriptive")}</option>
            <option value="number">{t("studio.formNumber")}</option>
          </NativeSelect>
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground text-xs">{t("studio.optionCount")}</span>
          <NativeSelect value={draft.option_count} onChange={(e) => setCount(Number(e.target.value))} data-testid="studio-option-count">
            {[2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>1–{n}</option>)}
          </NativeSelect>
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground text-xs">{t("studio.answerKey")}</span>
          <NativeSelect value={draft.correct_option ?? ""} data-testid="studio-key"
            onChange={(e) => set({ correct_option: e.target.value ? Number(e.target.value) : null })}>
            <option value="">{t("studio.noKey")}</option>
            {positions.map((n) => <option key={n} value={n}>{n}</option>)}
          </NativeSelect>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted-foreground">{t("studio.keySource")}:</span>
        <NativeSelect className="h-8 w-auto text-xs" value={draft.key_status} data-testid="studio-key-status"
          onChange={(e) => set({ key_status: e.target.value as KeyStatus })}>
          {KEY_STATUSES.map((k) => <option key={k} value={k}>{t(`studio.key_${k}`)}</option>)}
        </NativeSelect>
        {q.key_page && <Badge variant="outline">{t("studio.fromPage", { n: q.key_page })}</Badge>}
        {q.source_page && (
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={!documentId}
            onClick={() => setPreviewPage(q.source_page)}>
            <Eye className="size-3.5" /> {t("studio.textFromPage", { n: q.source_page })}
          </Button>
        )}
        {q.extraction_confidence != null && (
          <Badge variant={lowConf ? "destructive" : "secondary"}>
            OCR {Math.round(q.extraction_confidence * 100)}%
          </Badge>
        )}
        {q.key_status !== "verified_pdf" && q.key_status !== "manually_verified" && (
          <span className="text-amber-700 dark:text-amber-300">{t("studio.notScored")}</span>
        )}
      </div>

      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground text-xs">{t("studio.instruction")}</span>
        <Textarea lang="ja" className="min-h-24 text-base leading-relaxed" value={draft.instruction}
          data-testid="studio-instruction" onChange={(e) => set({ instruction: e.target.value })} />
      </label>
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground text-xs">{t("studio.prompt")}</span>
        <Textarea lang="ja" className="min-h-16 text-base" value={draft.question_text}
          placeholder={t("studio.promptPlaceholder")} onChange={(e) => set({ question_text: e.target.value })} />
      </label>

      <div className="space-y-2">
        <p className="text-muted-foreground text-xs">
          {t("studio.choices")} {draft.form_type === "number" && `· ${t("studio.numberOnlyHint")}`}
        </p>
        {draft.form_type === "descriptive" ? (
          <div className="space-y-2" data-testid="studio-choices">
            {positions.map((n) => (
              <div key={n} className={cn("flex items-start gap-2 rounded-xl border p-2",
                draft.correct_option === n && "border-primary bg-primary/5")}>
                <button type="button" onClick={() => set({ correct_option: n })} aria-label={t("studio.setKey", { n })}
                  className={cn("mt-1.5 flex size-7 shrink-0 items-center justify-center rounded-full border text-sm font-semibold",
                    draft.correct_option === n ? "bg-primary text-primary-foreground border-primary" : "hover:bg-muted")}>
                  {n}
                </button>
                <Textarea lang="ja" className="min-h-10 text-base" value={draft.options[n - 1] ?? ""}
                  data-testid={`studio-choice-${n}`}
                  onChange={(e) => {
                    const options = [...draft.options];
                    options[n - 1] = e.target.value;
                    set({ options });
                  }} />
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-wrap gap-2" role="radiogroup" data-testid="studio-number-choices">
            {positions.map((n) => (
              <button key={n} type="button" role="radio" aria-checked={draft.correct_option === n}
                onClick={() => set({ correct_option: n })}
                className={cn("flex size-11 items-center justify-center rounded-full border text-lg font-semibold",
                  draft.correct_option === n ? "bg-primary text-primary-foreground border-primary" : "hover:bg-muted")}>
                {n}
              </button>
            ))}
          </div>
        )}
      </div>

      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground text-xs">{t("studio.explanation")}</span>
        <Textarea className="min-h-24 text-base" value={draft.explanation} data-testid="studio-explanation"
          onChange={(e) => set({ explanation: e.target.value })} />
      </label>
      <PagePreview documentId={documentId} page={previewPage} pageCount={null} onChange={setPreviewPage} />
    </div>
  );
}
