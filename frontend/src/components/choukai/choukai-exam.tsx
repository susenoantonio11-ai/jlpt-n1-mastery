"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AudioLines,
  Bookmark,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Headphones,
  RotateCcw,
  Square,
  XCircle,
} from "lucide-react";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api";
import {
  clock,
  examViewSchema,
  kanjiNumber,
  OPTION_LABELS,
  questionLabel,
  type ChoukaiScore,
  type ExamView,
} from "@/lib/choukai-schemas";
import { useI18n } from "@/lib/i18n/auth-i18n";
import { cn } from "@/lib/utils";
import { ClipPlayerBar } from "./clip-player-bar";
import { SaveIndicator } from "./save-indicator";
import { useChoukaiAttempt } from "./use-choukai-attempt";
import { useClipPlayer } from "./use-clip-player";

/**
 * Exam Mode (試験モード): audio berjalan berurutan per soal (klip virtual dari file asli), lembar jawaban per
 * Mondai, timer, tandai soal. Tanpa transkrip, kunci, atau pembahasan: data itu memang tidak dikirim server
 * sampai jawaban dikumpulkan. Jawaban, tanda, posisi soal, dan batas waktu tersimpan di database, jadi ujian
 * bisa dilanjutkan dari perangkat mana pun; hasilnya masuk riwayat.
 */
export function ChoukaiExamMode() {
  const { id } = useParams<{ id: string }>();
  const { t } = useI18n();
  const [view, setView] = useState<ExamView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [autoNext, setAutoNext] = useState(true);
  const audioRef = useRef<HTMLAudioElement>(null);
  const session = useChoukaiAttempt(id, "exam", view != null);
  const { attempt, answers, marked, currentId, moveTo, serverNow } = session;
  const result = attempt?.status === "submitted" ? attempt.result : null;

  useEffect(() => {
    api(`/choukai/exams/${id}/exam`, examViewSchema)
      .then(setView)
      .catch((e) => setLoadError(e instanceof ApiError ? e.message : t("choukai.loadFailed")));
  }, [id, t]);

  // Timer (jam server): waktu habis = jawaban otomatis dikumpulkan (sekali saja)
  const deadline = attempt?.deadline_at ? new Date(attempt.deadline_at).getTime() : null;
  const deadlineRef = useRef<number | null>(null);
  const submittedRef = useRef(false);
  const submitRef = useRef<() => Promise<void>>(async () => undefined);
  useEffect(() => {
    deadlineRef.current = attempt?.status === "in_progress" ? deadline : null;
    submittedRef.current = attempt?.status === "submitted";
  }, [deadline, attempt?.status]);
  useEffect(() => {
    const timer = setInterval(() => {
      const n = serverNow();
      setNow(n);
      if (deadlineRef.current && n >= deadlineRef.current && !submittedRef.current) {
        submittedRef.current = true;
        void submitRef.current();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [serverNow]);

  const questions = useMemo(() => view?.questions ?? [], [view]);
  const found = questions.findIndex((q) => q.id === currentId);
  const index = found < 0 ? 0 : found;
  const current = questions[index];
  const clip = useMemo(() => (current ? { start: current.audio_start, end: current.audio_end } : null), [current]);

  const goTo = useCallback((i: number) => {
    const q = questions[Math.max(0, Math.min(i, questions.length - 1))];
    if (q) moveTo(q.id);
  }, [questions, moveTo]);

  const onClipEnd = useCallback(() => {
    if (autoNext && index < questions.length - 1) {
      goTo(index + 1);
      // Efek perpindahan soal di bawah memindahkan posisi ke awal klip berikutnya, lalu audio dilanjutkan
      setTimeout(() => void audioRef.current?.play().catch(() => undefined), 400);
    }
  }, [autoNext, index, questions.length, goTo]);
  const player = useClipPlayer(audioRef, clip, onClipEnd);

  // Soal berganti lewat navigasi: pindahkan posisi audio ke awal klip baru tanpa langsung memutar
  useEffect(() => {
    const el = audioRef.current;
    if (el && clip && (el.currentTime < clip.start || el.currentTime >= clip.end)) {
      el.currentTime = clip.start;
    }
  }, [clip]);

  const submit = useCallback(async () => {
    submittedRef.current = true;
    setSubmitting(true);
    audioRef.current?.pause();
    try {
      await session.submit();
    } catch (e) {
      submittedRef.current = false;
      toast.error(e instanceof ApiError ? e.message : t("choukai.submitFailed"));
    } finally {
      setSubmitting(false);
    }
  }, [session, t]);

  useEffect(() => {
    submitRef.current = submit;
  }, [submit]);
  const remaining = deadline ? Math.max(0, Math.round((deadline - now) / 1000)) : 0;
  const error = loadError ?? session.error?.message ?? null;

  if (error)
    return (
      <Alert variant="destructive" className="max-w-xl">
        <AlertDescription>
          {error}{" "}
          <Link href={`/practice/choukai/${id}`} className="underline">{t("choukai.openReview")}</Link>
        </AlertDescription>
      </Alert>
    );
  if (!view || !attempt || !current) return <Skeleton className="h-[480px] w-full" />;
  if (result) return <ExamResult id={id} title={view.title} result={result} onRetry={() => void session.start(true)} />;

  const sectionQs = questions.filter((q) => q.mondai_number === current.mondai_number);
  const answeredInSection = sectionQs.filter((q) => answers[q.id]).length;
  const answeredTotal = Object.keys(answers).length;
  const posInSection = sectionQs.findIndex((q) => q.id === current.id) + 1;
  const choose = session.choose;

  return (
    <div className="manabi-glass manabi-omatsuri relative" data-testid="choukai-exam">
      <SceneBackdrop theme="fuji-temple" />
      <div className="bg-card/85 mb-5 rounded-3xl border p-4 shadow-sm backdrop-blur sm:p-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <div className="bg-primary text-primary-foreground grid size-14 shrink-0 place-items-center rounded-2xl shadow">
            <Headphones className="size-7" />
          </div>
          <div>
            <h1 className="font-serif text-2xl font-semibold tracking-tight sm:text-3xl">
              Choukai Exam Mode / 聴解試験
            </h1>
            <p className="text-muted-foreground text-sm">{view.title}</p>
          </div>
        </div>
        <div className="bg-background/70 flex items-center gap-4 rounded-2xl border px-4 py-3">
          <Clock className="text-primary size-7" />
          <div>
            <p className="text-muted-foreground text-xs">{t("choukai.timeLeft")}</p>
            <p className={cn("text-2xl font-semibold tabular-nums", remaining < 300 && "text-destructive")}
              data-testid="exam-timer">
              {clock(remaining)}
            </p>
          </div>
          <Button variant="default" onClick={() => {
            if (window.confirm(t("choukai.confirmEnd", { n: questions.length - answeredTotal }))) void submit();
          }} disabled={submitting}>
            <Square className="size-4" /> {t("choukai.endExam")}
          </Button>
        </div>
      </div>

      <Card className="rounded-3xl">
        <CardContent className="space-y-5 p-4 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="text-primary font-serif text-3xl font-semibold">
                Mondai {current.mondai_number} — 問題{kanjiNumber(current.mondai_number)}
              </h2>
              <p className="text-muted-foreground font-serif text-xl">
                {kanjiNumber(current.question_number)}番 ({questionLabel(current)})
              </p>
            </div>
            <div className="w-full max-w-xs space-y-2">
              <p className="text-sm">{t("choukai.questionOf", { n: posInSection, total: sectionQs.length })}</p>
              <Progress value={(posInSection / sectionQs.length) * 100} />
            </div>
          </div>

          <ClipPlayerBar
            audioRef={audioRef}
            mediaId={view.media_id}
            label={t("choukai.examAudio", { mondai: current.mondai_number, n: current.question_number })}
            player={player}
            allowSeek={false}
            rates={false}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="bg-primary/10 text-primary inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-medium">
              <AudioLines className="size-4" />
              {player.playing ? t("choukai.playingQuestion", { n: current.question_number }) : t("choukai.readyQuestion", { n: current.question_number })}
            </span>
            <label className="text-muted-foreground flex items-center gap-2 text-sm">
              <input type="checkbox" checked={autoNext} onChange={(e) => setAutoNext(e.target.checked)} className="accent-primary" />
              {t("choukai.followAudio")}
            </label>
          </div>

          {(current.instruction || current.question_text || current.options.length > 0) && (
            <section className="bg-card/70 space-y-3 rounded-2xl border p-4" data-testid="question-paper" lang="ja">
              {current.instruction && (
                <p className="text-muted-foreground whitespace-pre-wrap text-sm leading-relaxed">{current.instruction}</p>
              )}
              {current.question_text && <p className="whitespace-pre-wrap leading-relaxed">{current.question_text}</p>}
              {current.options.length > 0 && (
                <ol className="space-y-1.5">
                  {current.options.map((o) => (
                    <li key={o.position} className="flex gap-3 text-base leading-relaxed">
                      <span className="text-primary w-5 shrink-0 font-semibold">{o.position}</span>
                      <span className="whitespace-pre-wrap">{o.text}</span>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}

          <section className="rounded-2xl border p-4" aria-label={t("choukai.answerSheet")}>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h3 className="flex items-center gap-2 font-serif text-xl font-semibold">
                <ClipboardList className="text-primary size-6" /> {t("choukai.answerSheet")}
                <span className="text-muted-foreground hidden font-sans text-sm font-normal sm:inline">
                  | {t("choukai.answerSheetHint")}
                </span>
              </h3>
              <span className="bg-primary/10 text-primary inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium">
                <CheckCircle2 className="size-4" /> {t("choukai.answeredCount", { n: answeredInSection, total: sectionQs.length })}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {sectionQs.map((q) => {
                const active = q.id === current.id;
                const picked = answers[q.id];
                return (
                  <div
                    key={q.id}
                    className={cn("rounded-xl border bg-card/70 transition", active && "border-primary ring-primary/30 ring-2")}
                    data-testid={`sheet-${q.mondai_number}-${q.question_number}${q.sub_number ? `-${q.sub_number}` : ""}`}
                  >
                    <button
                      type="button"
                      onClick={() => goTo(questions.indexOf(q))}
                      className={cn("flex w-full items-center justify-center gap-1 rounded-t-xl border-b py-1.5 text-lg font-semibold",
                        active ? "bg-primary/10 text-primary" : "bg-muted/50")}
                    >
                      {q.question_number}
                      {q.sub_number ? <span className="text-xs font-normal">-{q.sub_number}</span> : null}
                      {marked.has(q.id) && <Bookmark className="fill-primary text-primary size-3.5" />}
                    </button>
                    <div className="p-2" role="radiogroup" aria-label={questionLabel(q)}>
                      {Array.from({ length: q.option_count }, (_, k) => k + 1).map((opt) => (
                        <label key={opt}
                          className={cn("flex cursor-pointer items-center justify-between rounded-md px-2 py-1 text-sm",
                            picked === opt && "bg-primary/10 font-semibold")}>
                          <span className="flex items-center gap-2">
                            <input type="radio" name={`q-${q.id}`} checked={picked === opt}
                              onChange={() => choose(q.id, opt)} className="accent-primary size-4" />
                            {OPTION_LABELS[opt - 1]}
                          </span>
                          {picked === opt && <CheckCircle2 className="size-4 text-emerald-600" />}
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => goTo(index - 1)} disabled={index === 0}>
              <ChevronLeft className="size-4" /> {t("choukai.prev")}
            </Button>
            <Button variant="outline" onClick={() => session.toggleMark(current.id)}>
              <Bookmark className={cn("size-4", marked.has(current.id) && "fill-primary text-primary")} /> {t("choukai.mark")}
            </Button>
            <div className="flex-1" />
            <SaveIndicator state={session.saveState} />
            {index < questions.length - 1 ? (
              <Button onClick={() => goTo(index + 1)}>
                {t("choukai.next")} <ChevronRight className="size-4" />
              </Button>
            ) : (
              <Button onClick={() => void submit()} disabled={submitting}>{t("choukai.submit")}</Button>
            )}
          </div>

          <nav className="bg-muted/40 grid gap-1 rounded-2xl border p-1" aria-label={t("choukai.navigator")}
            style={{ gridTemplateColumns: `repeat(${view.sections.length}, minmax(0, 1fr))` }}>
            {view.sections.map((s) => {
              const qs = questions.filter((q) => q.mondai_number === s.mondai_number);
              const first = questions.findIndex((q) => q.mondai_number === s.mondai_number);
              const active = s.mondai_number === current.mondai_number;
              const done = qs.filter((q) => answers[q.id]).length;
              return (
                <button key={s.mondai_number} type="button" disabled={first < 0} onClick={() => goTo(first)}
                  className={cn("flex items-center justify-center gap-2 rounded-xl px-2 py-2 text-left text-sm transition",
                    active ? "bg-primary text-primary-foreground shadow" : "hover:bg-card")}>
                  <Headphones className="hidden size-5 sm:block" />
                  <span>
                    <span className="block font-semibold">Mondai {s.mondai_number}</span>
                    <span className="block text-xs opacity-80">{done}/{qs.length}</span>
                  </span>
                </button>
              );
            })}
          </nav>
        </CardContent>
      </Card>
    </div>
  );
}

function ExamResult({ id, title, result, onRetry }: { id: string; title: string; result: ChoukaiScore; onRetry: () => void }) {
  const { t } = useI18n();
  const pct = result.accuracy == null ? null : Math.round(result.accuracy * 100);
  return (
    <div className="manabi-glass manabi-omatsuri relative space-y-5" data-testid="choukai-result">
      <SceneBackdrop theme="fuji-temple" />
      <div className="bg-card/85 mb-5 rounded-3xl border p-4 shadow-sm backdrop-blur sm:p-5">
        <h1 className="font-serif text-3xl font-semibold">{t("choukai.resultTitle")}</h1>
        <p className="text-muted-foreground text-sm">{title}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Card><CardContent className="p-4">
          <p className="text-muted-foreground text-xs">{t("choukai.score")}</p>
          <p className="text-primary text-3xl font-semibold">{pct == null ? "–" : `${pct}%`}</p>
          <p className="text-muted-foreground text-xs">{t("choukai.correctOfKeyed", { n: result.correct, total: result.with_key })}</p>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <p className="text-muted-foreground text-xs">{t("choukai.answered")}</p>
          <p className="text-3xl font-semibold">{result.answered}/{result.total}</p>
        </CardContent></Card>
        <Card><CardContent className="p-4">
          <p className="text-muted-foreground text-xs">{t("choukai.withoutKey")}</p>
          <p className="text-3xl font-semibold">{result.total - result.with_key}</p>
          <p className="text-muted-foreground text-xs">{t("choukai.withoutKeyHint")}</p>
        </CardContent></Card>
      </div>
      <Card><CardContent className="space-y-4 p-4">
        {result.sections.map((s) => (
          <div key={s.mondai_number}>
            <div className="mb-2 flex items-center justify-between text-sm">
              <span className="font-semibold">Mondai {s.mondai_number} — 問題{kanjiNumber(s.mondai_number)}</span>
              <span className="text-muted-foreground">{t("choukai.correctOfKeyed", { n: s.correct, total: s.with_key })}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {result.questions.filter((q) => q.mondai_number === s.mondai_number).map((q) => (
                <span key={q.id} title={q.explanation ?? undefined}
                  className={cn("inline-flex min-w-16 items-center justify-center gap-1 rounded-md border px-2 py-1 text-xs",
                    q.result === "correct" && "border-emerald-300 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200",
                    q.result === "wrong" && "border-red-300 bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-200",
                    q.result === "unanswered" && "bg-muted text-muted-foreground")}>
                  {q.result === "correct" && <CheckCircle2 className="size-3" />}
                  {q.result === "wrong" && <XCircle className="size-3" />}
                  {questionLabel(q)} {q.selected ? OPTION_LABELS[q.selected - 1] : "–"}
                  {q.correct_option && q.result === "wrong" ? ` → ${OPTION_LABELS[q.correct_option - 1]}` : ""}
                </span>
              ))}
            </div>
          </div>
        ))}
      </CardContent></Card>
      <div className="flex flex-wrap gap-2">
        <Button asChild><Link href={`/practice/choukai/${id}/learn`}><BookOpen className="size-4" /> {t("choukai.toLearning")}</Link></Button>
        <Button variant="outline" onClick={onRetry}><RotateCcw className="size-4" /> {t("choukai.retry")}</Button>
        <Button variant="ghost" asChild><Link href="/practice/choukai">{t("choukai.backToList")}</Link></Button>
      </div>
    </div>
  );
}
