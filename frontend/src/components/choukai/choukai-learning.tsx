"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, ChevronLeft, ChevronRight, Headphones, Lightbulb, XCircle } from "lucide-react";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api, ApiError } from "@/lib/api";
import {
  choiceText,
  choukaiLearnerPath,
  clock,
  kanjiNumber,
  learningViewSchema,
  OPTION_LABELS,
  questionLabel,
  type LearningView,
} from "@/lib/choukai-schemas";
import { useI18n } from "@/lib/i18n/auth-i18n";
import { cn } from "@/lib/utils";
import { ClipPlayerBar } from "./clip-player-bar";
import { SaveIndicator } from "./save-indicator";
import { useChoukaiAttempt } from "./use-choukai-attempt";
import { useClipPlayer } from "./use-clip-player";

const DEFAULT_PROMPT = "音声を聞いて、正しいものを選んでください。";

/**
 * Learning Mode (学習モード): audio per soal sinkron dengan transkrip, segmentasi, topik, jawaban,
 * pembahasan, dan kosakata. Soal aktif menentukan semuanya: klip, transkrip, dan pembahasan ikut berganti.
 */
export function ChoukaiLearningMode() {
  const { id } = useParams<{ id: string }>();
  const { t } = useI18n();
  const [view, setView] = useState<LearningView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const session = useChoukaiAttempt(id, "learning", view != null);
  const picked = session.answers;
  const audioRef = useRef<HTMLAudioElement>(null);
  const activeLine = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    api(`/choukai/exams/${id}/learning`, learningViewSchema)
      .then(setView)
      .catch((e) => setError(e instanceof ApiError ? e.message : t("choukai.loadFailed")));
  }, [id, t]);

  const questions = useMemo(() => view?.questions ?? [], [view]);
  // Posisi soal tersimpan di database: Learning Mode dilanjutkan dari soal terakhir yang dibuka
  const found = questions.findIndex((x) => x.id === session.currentId);
  const index = found < 0 ? 0 : found;
  const setIndex = (i: number) => {
    const next = questions[Math.max(0, Math.min(i, questions.length - 1))];
    if (next) session.moveTo(next.id);
  };
  const q = questions[index];
  const clip = useMemo(
    () => (q && q.audio_start != null && q.audio_end != null ? { start: q.audio_start, end: q.audio_end } : null),
    [q],
  );
  const player = useClipPlayer(audioRef, clip);

  useEffect(() => {
    const el = audioRef.current;
    if (el && clip) {
      el.pause();
      el.currentTime = clip.start;
    }
  }, [clip]);

  const activeSeg = q?.segments.findIndex((s, i) =>
    player.time >= s.start_time && (i === q.segments.length - 1 || player.time < q.segments[i + 1].start_time)) ?? -1;
  useEffect(() => {
    if (player.playing) activeLine.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [activeSeg, player.playing]);

  if (error)
    return <Alert variant="destructive" className="max-w-xl"><AlertDescription>{error}</AlertDescription></Alert>;
  if (session.error)
    return <Alert variant="destructive" className="max-w-xl"><AlertDescription>{session.error.message}</AlertDescription></Alert>;
  if (!view || !session.attempt) return <Skeleton className="h-[480px] w-full" />;
  if (!q) return <Alert className="max-w-xl"><AlertDescription>{t("choukai.noQuestions")}</AlertDescription></Alert>;

  const sectionQs = questions.filter((x) => x.mondai_number === q.mondai_number);
  const pos = sectionQs.findIndex((x) => x.id === q.id) + 1;
  const choice = picked[q.id];
  const revealed = choice != null;

  return (
    <div className="manabi-glass manabi-omatsuri relative" data-testid="choukai-learning">
      <SceneBackdrop theme="fuji-temple" />
      <div className="bg-card/85 mb-5 rounded-3xl border p-4 shadow-sm backdrop-blur sm:p-5">
      <nav className="text-muted-foreground mb-3 flex flex-wrap items-center gap-1 text-sm">
        <Link href="/practice/choukai" className="hover:underline">Choukai</Link> <ChevronRight className="size-3" />
        <Link href={choukaiLearnerPath(id)} className="hover:underline">{view.title}</Link> <ChevronRight className="size-3" />
        <span className="text-primary font-medium">Learning Mode</span>
      </nav>
      <div className="flex items-center gap-4">
        <div className="bg-primary text-primary-foreground grid size-14 shrink-0 place-items-center rounded-2xl shadow">
          <Headphones className="size-7" />
        </div>
        <div>
          <h1 className="font-serif text-2xl font-semibold tracking-tight sm:text-3xl">Choukai Learning Mode</h1>
          <p className="text-muted-foreground text-sm">{t("choukai.learningDesc")}</p>
        </div>
      </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.1fr_1fr_1fr]">
        <Card className="rounded-3xl"><CardContent className="space-y-4 p-4 sm:p-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-primary font-serif text-xl font-semibold whitespace-nowrap xl:text-2xl">
                Mondai {q.mondai_number} — 問題{kanjiNumber(q.mondai_number)}
              </h2>
              <p className="text-muted-foreground font-serif text-lg">
                {kanjiNumber(q.question_number)}番 ({t("choukai.questionShort", { n: pos, total: sectionQs.length })})
              </p>
            </div>
            <div className="flex items-center gap-1">
              <Button size="icon" variant="outline" aria-label={t("choukai.prev")} disabled={index === 0}
                onClick={() => setIndex(index - 1)}><ChevronLeft className="size-4" /></Button>
              <span className="bg-muted rounded-full px-3 py-1 text-sm whitespace-nowrap tabular-nums">{pos} / {sectionQs.length}</span>
              <Button size="icon" variant="outline" aria-label={t("choukai.next")} disabled={index >= questions.length - 1}
                onClick={() => setIndex(index + 1)}><ChevronRight className="size-4" /></Button>
            </div>
          </div>
          <SaveIndicator state={session.saveState} />
          {clip ? (
            <ClipPlayerBar audioRef={audioRef} mediaId={view.media_id}
              label={`Mondai ${q.mondai_number} · ${questionLabel(q)} · ${clock(clip.start)}–${clock(clip.end)}`} player={player} />
          ) : (
            <Alert><AlertDescription>{t("choukai.clipMissing")}</AlertDescription></Alert>
          )}
          <div className="rounded-2xl border p-4">
            <p className="text-primary mb-1 font-serif text-lg font-semibold">{t("choukai.question")}</p>
            {q.instruction ? (
              <p className="text-muted-foreground mb-3 whitespace-pre-wrap text-sm leading-relaxed" lang="ja">{q.instruction}</p>
            ) : (
              <p className="text-muted-foreground mb-3 text-sm">（{DEFAULT_PROMPT}）</p>
            )}
            {q.question_text && <p className="mb-3 whitespace-pre-wrap font-medium" lang="ja">{q.question_text}</p>}
            <div className="space-y-1.5" role="radiogroup">
              {Array.from({ length: q.option_count }, (_, k) => k + 1).map((opt) => {
                const isPicked = choice === opt;
                const isCorrect = q.correct_option === opt;
                return (
                  <label key={opt} className={cn("flex cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-sm",
                    isPicked && "bg-primary/10 font-semibold",
                    revealed && isCorrect && "bg-emerald-50 dark:bg-emerald-950/40")}>
                    <span className="flex items-start gap-2">
                      <input type="radio" name={`learn-${q.id}`} checked={isPicked} className="accent-primary mt-1 size-4"
                        onChange={() => session.choose(q.id, opt)} />
                      <span className="w-4 shrink-0">{OPTION_LABELS[opt - 1]}</span>
                      {choiceText(q.options, opt) && (
                        <span className="whitespace-pre-wrap font-normal" lang="ja">{choiceText(q.options, opt)}</span>
                      )}
                    </span>
                    {revealed && isCorrect && <CheckCircle2 className="size-4 text-emerald-600" />}
                    {revealed && isPicked && q.correct_option != null && !isCorrect && <XCircle className="text-destructive size-4" />}
                  </label>
                );
              })}
            </div>
          </div>
        </CardContent></Card>

        <Card className="rounded-3xl"><CardContent className="p-4 sm:p-5">
          <Tabs defaultValue="transcript">
            <TabsList className="mb-3">
              <TabsTrigger value="transcript">{t("choukai.tabTranscript")}</TabsTrigger>
              <TabsTrigger value="segments">{t("choukai.tabSegments")}</TabsTrigger>
              <TabsTrigger value="topics">{t("choukai.tabTopics")}</TabsTrigger>
            </TabsList>
            <TabsContent value="transcript" className="max-h-[420px] space-y-1 overflow-y-auto pr-1">
              {q.segments.length === 0 && <p className="text-muted-foreground text-sm">{t("choukai.noTranscript")}</p>}
              {q.segments.map((s, i) => (
                <button key={`${s.start_time}-${i}`} type="button" ref={i === activeSeg ? activeLine : undefined}
                  onClick={() => { player.seek(Math.max(s.start_time, q.audio_start ?? 0)); void player.play(); }}
                  className={cn("flex w-full gap-3 rounded-lg px-2 py-1.5 text-left text-sm transition hover:bg-muted",
                    i === activeSeg && "bg-primary/10")}>
                  <span className="text-muted-foreground w-12 shrink-0 tabular-nums">{clock(Math.max(0, s.start_time - (q.audio_start ?? 0)))}</span>
                  <span lang="ja">{s.text}</span>
                </button>
              ))}
            </TabsContent>
            <TabsContent value="segments" className="space-y-2 text-sm">
              <Row label={t("choukai.segMarker")} value={clock(q.audio_start)} />
              <Row label={t("choukai.segSpeechEnd")} value={clock(q.speech_end)} />
              <Row label={t("choukai.segClipEnd")} value={clock(q.audio_end)} />
              <Row label={t("choukai.segDuration")}
                value={q.audio_start != null && q.audio_end != null ? clock(q.audio_end - q.audio_start) : "–"} />
              <p className="text-muted-foreground pt-2 text-xs">{t("choukai.segHint")}</p>
            </TabsContent>
            <TabsContent value="topics" className="space-y-2">
              {q.topics.length === 0 && <p className="text-muted-foreground text-sm">{t("choukai.noTopics")}</p>}
              {q.topics.map((topic) => <Badge key={topic} variant="secondary" className="mr-1">{topic}</Badge>)}
            </TabsContent>
          </Tabs>
        </CardContent></Card>

        <Card className="rounded-3xl"><CardContent className="p-4 sm:p-5">
          <Tabs defaultValue="explain">
            <TabsList className="mb-3">
              <TabsTrigger value="explain">{t("choukai.tabExplanation")}</TabsTrigger>
              <TabsTrigger value="vocab">{t("choukai.tabVocab")}</TabsTrigger>
            </TabsList>
            <TabsContent value="explain" className="space-y-3 text-sm">
              {!revealed ? (
                <p className="text-muted-foreground">{t("choukai.answerFirst")}</p>
              ) : q.correct_option == null ? (
                <Alert><AlertDescription>{t("choukai.noKey")}</AlertDescription></Alert>
              ) : (
                <div className={cn("flex items-center gap-2 rounded-lg border px-3 py-2 font-semibold",
                  choice === q.correct_option ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
                    : "border-red-300 bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-200")}>
                  {choice === q.correct_option ? <CheckCircle2 className="size-4" /> : <XCircle className="size-4" />}
                  {t("choukai.correctAnswer", { opt: OPTION_LABELS[q.correct_option - 1] })}
                  {q.answer_source !== "verified" && <Badge variant="outline" className="ml-auto">{t("choukai.unverified")}</Badge>}
                </div>
              )}
              {revealed && q.explanation && (
                <div>
                  <p className="text-primary mb-1 font-serif text-base font-semibold">{t("choukai.tabExplanation")}</p>
                  <p className="whitespace-pre-line">{q.explanation}</p>
                </div>
              )}
              {revealed && !q.explanation && (
                <p className="text-muted-foreground flex items-center gap-2"><Lightbulb className="size-4" /> {t("choukai.noExplanation")}</p>
              )}
            </TabsContent>
            <TabsContent value="vocab" className="text-muted-foreground text-sm">
              {t("choukai.noVocab")}
            </TabsContent>
          </Tabs>
        </CardContent></Card>
      </div>

      <nav className="bg-card mt-4 grid gap-1 rounded-2xl border p-1 shadow-sm" aria-label={t("choukai.navigator")}
        style={{ gridTemplateColumns: `repeat(${view.sections.length}, minmax(0, 1fr))` }}>
        {view.sections.map((s) => {
          const first = questions.findIndex((x) => x.mondai_number === s.mondai_number);
          const active = s.mondai_number === q.mondai_number;
          return (
            <button key={s.mondai_number} type="button" disabled={first < 0} onClick={() => setIndex(first)}
              className={cn("flex items-center justify-center gap-2 rounded-xl px-2 py-2 text-sm transition",
                active ? "bg-primary text-primary-foreground shadow" : "hover:bg-muted")}>
              <Headphones className="hidden size-5 sm:block" />
              <span className="text-left">
                <span className="block font-semibold">Mondai {s.mondai_number}</span>
                <span className="block text-xs opacity-80">{s.question_count} {t("choukai.questionsUnit")}</span>
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between border-b py-1.5 last:border-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium tabular-nums">{value}</span>
    </div>
  );
}
