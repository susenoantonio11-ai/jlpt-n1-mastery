"use client";

import { localizeTitle } from "@/lib/i18n/server-text";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  Loader2,
  Send,
  XCircle,
} from "lucide-react";
import { CollectZone } from "@/components/collect/collect-provider";
import {
  FuriganaText,
  StemText,
  tokenArrayFrom,
} from "@/components/questions/japanese-text";
import {
  AnswerOriginBadge,
  CategoryBadge,
} from "@/components/questions/badges";
import { PageHeader } from "@/components/layout/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/components/auth/auth-provider";
import { api } from "@/lib/api";
import { CATEGORY_LABEL } from "@/lib/labels";
import {
  formatClock,
  sessionSchema,
  type PracticeSession,
  type SessionItem,
} from "@/lib/practice-schemas";
import type { Category } from "@/lib/schemas";
import { AudioPlayer, MediaImage } from "@/components/media/audio-player";
import { tNow, useI18n } from "@/lib/i18n/auth-i18n";

export function SessionPlayer() {
  const { t: tx } = useI18n();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const [s, setS] = useState<PracticeSession | null>(null);
  const [idx, setIdx] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [furigana, setFurigana] = useState(
    user?.settings?.show_furigana ?? true,
  );
  const [remaining, setRemaining] = useState<number | null>(null);
  const shownAt = useRef(0);
  const autoSubmitted = useRef(false);

  const apply = useCallback((next: PracticeSession) => {
    setS(next);
    setRemaining(next.remaining_seconds);
  }, []);

  useEffect(() => {
    api(`/practice/sessions/${id}`, sessionSchema)
      .then((r) => {
        // Mock per level (timer per bagian) punya halaman ujian sendiri
        if (r.timer) {
          router.replace(`/mock-exam/session/${r.id}`);
          return;
        }
        apply(r);
        // Lanjutkan dari soal pertama yang belum dijawab
        const first = r.items.findIndex((x) => !x.answer?.selected_option_id);
        setIdx(first >= 0 && r.status === "in_progress" ? first : 0);
      })
      .catch((e) =>
        setError(e instanceof Error ? e.message : tNow("ses.gagal_memuat_sesi")),
      );
  }, [id, apply, router]);

  useEffect(() => {
    shownAt.current = nowMs();
  }, [idx]);

  const submit = useCallback(async () => {
    setBusy(true);
    try {
      apply(
        await api(`/practice/sessions/${id}/submit`, sessionSchema, {
          method: "POST",
        }),
      );
      setConfirm(false);
      setIdx(0);
      window.scrollTo({ top: 0 });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tNow("ses.gagal_mengumpulkan"));
    } finally {
      setBusy(false);
    }
  }, [id, apply]);

  // Timer tampilan. Server tetap memegang batas waktu sebenarnya.
  const inProgress = s?.status === "in_progress";
  useEffect(() => {
    if (!inProgress || remaining === null) return;
    if (remaining <= 0) {
      if (!autoSubmitted.current) {
        autoSubmitted.current = true;
        toast.warning(tNow("ses.waktu_habis_jawaban_dikumpulkan"));
        void submit();
      }
      return;
    }
    const t = setTimeout(
      () => setRemaining((r) => (r === null ? r : r - 1)),
      1000,
    );
    return () => clearTimeout(t);
  }, [remaining, inProgress, submit]);

  const item = s?.items[idx];

  async function choose(it: SessionItem, optionId: string) {
    if (!s || s.status !== "in_progress" || busy) return;
    if (s.instant_feedback && it.answer?.selected_option_id) return;
    setBusy(true);
    try {
      const next = await api(
        `/practice/sessions/${id}/answers`,
        sessionSchema,
        {
          method: "POST",
          body: {
            question_id: it.question_id,
            option_id: optionId,
            time_spent_ms: nowMs() - shownAt.current,
          },
        },
      );
      apply(next);
      shownAt.current = nowMs();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("ses.gagal_menyimpan_jawaban"));
      api(`/practice/sessions/${id}`, sessionSchema)
        .then(apply)
        .catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  async function toggleMark(it: SessionItem) {
    try {
      apply(
        await api(`/practice/sessions/${id}/mark`, sessionSchema, {
          method: "POST",
          body: { question_id: it.question_id, marked: !it.marked },
        }),
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("ses.gagal"));
    }
  }

  const answered = useMemo(
    () => s?.items.filter((x) => x.answer?.selected_option_id).length ?? 0,
    [s],
  );

  if (error)
    return (
      <Alert variant="destructive">
        <AlertTitle>{tx("ses.sesi_tidak_bisa_dibuka")}</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  if (!s || !item) return <Skeleton className="h-96 w-full" />;

  const closed = s.status !== "in_progress";
  const backHref = s.mode === "mock" ? "/mock-exam" : s.mode === "exam" ? "/exam" : "/practice";

  return (
    <>
      <PageHeader
        title={localizeTitle(s.title)}
        description={tx("ses.total_questions_soal_instant_feedback", { total_questions: s.total_questions, instant_feedback_umpan_balik_langsung_hasil_setelah_dikumpulkan: s.instant_feedback ? "umpan balik langsung" : "hasil setelah dikumpulkan" })}
        actions={
          <div className="flex items-center gap-2">
            {remaining !== null && inProgress && (
              <Badge
                variant={remaining < 300 ? "destructive" : "secondary"}
                className="font-mono text-sm"
                aria-live="off"
              >
                <Clock /> {formatClock(remaining)}
              </Badge>
            )}
            <Button variant="outline" asChild>
              <Link href={backHref}>{tx("ses.keluar")}</Link>
            </Button>
          </div>
        }
      />

      {closed && <ResultSummary s={s} onRetry={() => router.push(backHref)} />}

      <div className="grid gap-4 lg:grid-cols-[1fr_16rem]">
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground text-sm">
                {tx("ses.soal")} {idx + 1}/{s.items.length}
              </span>
              <CategoryBadge category={item.category} />
              {item.section && s.mode === "mock" && (
                <Badge variant="outline">{item.section}</Badge>
              )}
            </div>
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2">
                <Switch
                  id="pfuri"
                  checked={furigana}
                  onCheckedChange={setFurigana}
                />
                <Label htmlFor="pfuri" className="text-xs">
                  {tx("ses.furigana")}
                </Label>
              </div>
              {!s.instant_feedback && inProgress && (
                <Button
                  size="sm"
                  variant={item.marked ? "default" : "outline"}
                  onClick={() => void toggleMark(item)}
                >
                  <Flag /> {item.marked ? tx("ses.ditandai") : tx("ses.tandai")}
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent
            className={`space-y-4 ${furigana ? "" : "furigana-hidden"}`}
          >
            <CollectZone
              className="space-y-4"
              source={{ module: item.category === "reading" ? "reading" : "practice", questionId: item.question_id }}
            >
            <QuestionBody item={item} />
            <ol className="space-y-2">
              {item.options.map((o, i) => {
                const selected = item.answer?.selected_option_id === o.id;
                const isCorrect =
                  item.revealed && item.answer?.correct_option_id === o.id;
                const isWrong = item.revealed && selected && !isCorrect;
                const locked =
                  closed ||
                  (s.instant_feedback && !!item.answer?.selected_option_id);
                const optTokens = tokenArrayFrom(
                  (item.furigana?.options as unknown[] | undefined)?.[i],
                );
                return (
                  <li key={o.id}>
                    <button
                      type="button"
                      disabled={locked || busy}
                      onClick={() => void choose(item, o.id)}
                      aria-pressed={selected}
                      className={`flex w-full items-center gap-3 rounded-md border px-3 py-2.5 text-left transition-colors disabled:cursor-default ${
                        isCorrect
                          ? "border-emerald-500 bg-emerald-500/10"
                          : isWrong
                            ? "border-red-500 bg-red-500/10"
                            : selected
                              ? "border-primary bg-primary/10"
                              : "hover:bg-muted"
                      }`}
                    >
                      <span className="text-muted-foreground w-4 text-sm">
                        {o.position}
                      </span>
                      <span
                        lang="ja"
                        className="flex-1 text-base leading-loose"
                      >
                        {optTokens ? (
                          <FuriganaText tokens={optTokens} inline />
                        ) : o.text_ja.trim() === String(o.position) ? (
                          // Choukai: pilihan dibacakan di audio, cukup nomornya (1–4) seperti lembar JLPT
                          <span className="text-muted-foreground text-sm">（音声）</span>
                        ) : (
                          o.text_ja
                        )}
                      </span>
                      {isCorrect && (
                        <CheckCircle2
                          className="size-5 text-emerald-600"
                          aria-label={tx("ses.benar")}
                        />
                      )}
                      {isWrong && (
                        <XCircle
                          className="size-5 text-red-600"
                          aria-label={tx("ses.salah")}
                        />
                      )}
                    </button>
                  </li>
                );
              })}
            </ol>

            {item.revealed && (
              <div className="space-y-2 rounded-md border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  {item.answer?.selected_option_id ? (
                    item.answer.is_correct ? (
                      <Badge className="bg-emerald-600">{tx("ses.benar")}</Badge>
                    ) : (
                      <Badge variant="destructive">{tx("ses.salah")}</Badge>
                    )
                  ) : (
                    <Badge variant="secondary">{tx("ses.tidak_dijawab")}</Badge>
                  )}
                  {item.answer_origin && (
                    <AnswerOriginBadge origin={item.answer_origin} />
                  )}
                </div>
                {item.answer_origin === "ai_suggested" && (
                  <p className="text-xs text-violet-700 dark:text-violet-400">
                    {tx("ses.kunci_soal_ini_masih_saran")}
                  </p>
                )}
                {item.translation_id && (
                  <p className="text-muted-foreground">{item.translation_id}</p>
                )}
                {item.explanation && (
                  <p className="whitespace-pre-wrap">{item.explanation}</p>
                )}
                {item.transcript_ja && (
                  <details>
                    <summary className="cursor-pointer">{tx("ses.skrip_audio")}</summary>
                    <p lang="ja" className="mt-1 whitespace-pre-wrap">
                      {item.transcript_ja}
                    </p>
                  </details>
                )}
                <Link
                  className="text-primary text-xs underline"
                  href={`/questions/${item.question_id}`}
                  target="_blank"
                >
                  {tx("ses.buka_pembahasan_lengkap")} {item.code}
                </Link>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <Button
                variant="outline"
                disabled={idx === 0}
                onClick={() => setIdx((i) => i - 1)}
              >
                <ChevronLeft /> {tx("ses.sebelumnya")}
              </Button>
              {idx < s.items.length - 1 ? (
                <Button
                  variant={
                    item.answer?.selected_option_id ? "default" : "outline"
                  }
                  onClick={() => setIdx((i) => i + 1)}
                >
                  {tx("ses.berikutnya")} <ChevronRight />
                </Button>
              ) : (
                inProgress && (
                  <Button onClick={() => setConfirm(true)}>
                    <Send /> {tx("ses.kumpulkan")}
                  </Button>
                )
              )}
            </div>
            </CollectZone>
          </CardContent>
        </Card>

        <Card className="h-fit">
          <CardHeader>
            <CardTitle className="text-sm">
              {answered}/{s.items.length} {tx("ses.dijawab")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Progress value={(answered / s.items.length) * 100} />
            <div
              className="grid grid-cols-6 gap-1.5"
              role="list"
              aria-label={tx("ses.navigasi_soal")}
            >
              {s.items.map((x, i) => {
                const done = !!x.answer?.selected_option_id;
                const tone = x.revealed
                  ? x.answer?.is_correct
                    ? "bg-emerald-500 text-white"
                    : "bg-red-500 text-white"
                  : done
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted";
                return (
                  <button
                    key={x.question_id}
                    type="button"
                    role="listitem"
                    onClick={() => setIdx(i)}
                    aria-label={tx("ses.soal_i_1_marked_ditandai", { i_1: i + 1, marked_ditandai: x.marked ? ", ditandai" : "" })}
                    className={`relative h-8 rounded text-xs font-medium ${tone} ${i === idx ? "ring-ring ring-2 ring-offset-1" : ""}`}
                  >
                    {i + 1}
                    {x.marked && (
                      <span className="absolute -top-1 -right-1 size-2 rounded-full bg-amber-500" />
                    )}
                  </button>
                );
              })}
            </div>
            {inProgress && (
              <Button
                className="w-full"
                variant="outline"
                onClick={() => setConfirm(true)}
                disabled={busy}
              >
                <Send /> {tx("ses.kumpulkan")}
              </Button>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tx("ses.kumpulkan_jawaban")}</DialogTitle>
            <DialogDescription>
              {answered < s.items.length
                ? tx("ses.length_answered_soal_belum_dijawab", { length_answered: s.items.length - answered })
                : tx("ses.semua_soal_sudah_dijawab")}{" "}
              {s.items.some((x) => x.marked) &&
                tx("ses.masih_ada_soal_yang_kamu")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(false)}>
              {tx("ses.kembali")}
            </Button>
            <Button onClick={() => void submit()} disabled={busy}>
              {busy && <Loader2 className="animate-spin" />} {tx("ses.kumpulkan")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function QuestionBody({ item }: { item: SessionItem }) {
  const { t: tx } = useI18n();
  const f = item.furigana;
  const stem = tokenArrayFrom(f?.tokens);
  const prompt = tokenArrayFrom(f?.prompt);
  const passage = tokenArrayFrom(f?.passage);
  // Untuk 聴解, teks di passage_ja biasanya skrip audio: disembunyikan sampai jawaban dibuka
  const showPassage = item.category !== "listening" || item.revealed;
  return (
    <>
      {item.audio_asset_id && (
        <AudioPlayer
          key={`${item.question_id}-${item.audio_asset_id}`}
          assetId={item.audio_asset_id}
          clip={item.audio_start_ms != null && item.audio_end_ms != null
            ? { start: item.audio_start_ms / 1000, end: item.audio_end_ms / 1000 } : null}
        />
      )}
      {item.image_asset_id && (
        <MediaImage assetId={item.image_asset_id} alt={tx("ses.gambar_soal")} />
      )}
      {item.prompt_ja &&
        (prompt ? (
          <FuriganaText
            tokens={prompt}
            className="text-muted-foreground text-sm leading-loose"
          />
        ) : (
          <p lang="ja" className="text-muted-foreground text-sm">
            {item.prompt_ja}
          </p>
        ))}
      {item.passage_ja && showPassage && (
        <div
          lang="ja"
          className="bg-muted/50 max-h-[50vh] overflow-y-auto rounded-md p-4 text-base leading-loose whitespace-pre-wrap"
        >
          {passage ? <FuriganaText tokens={passage} inline /> : item.passage_ja}
        </div>
      )}
      {stem ? (
        <FuriganaText
          tokens={stem}
          target={item.target_text}
          className="text-xl leading-[2.4]"
        />
      ) : (
        <StemText
          text={item.stem_ja}
          target={item.target_text}
          className="text-xl"
        />
      )}
    </>
  );
}

function ResultSummary({
  s,
  onRetry,
}: {
  s: PracticeSession;
  onRetry: () => void;
}) {
  const { t: tx } = useI18n();
  const pct = s.total_questions
    ? Math.round(((s.correct_count ?? 0) / s.total_questions) * 100)
    : 0;
  const est = s.estimated_result;
  const hasUnverified = s.items.some((x) => x.answer_origin === "ai_suggested");
  return (
    <Card className="mb-4">
      <CardHeader>
        <CardTitle>
          {s.status === "expired"
            ? tx("ses.waktu_habis")
            : s.status === "abandoned"
              ? tx("ses.sesi_dihentikan")
              : ""}
          {tx("ses.skor")} {s.correct_count ?? 0}/{s.total_questions} ({pct}%)
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {s.breakdown && (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {s.breakdown.map((b) => (
              <div key={b.category} className="rounded-md border p-3">
                <p className="font-medium">
                  {CATEGORY_LABEL[b.category as Category]?.id ?? b.category}
                </p>
                <p className="text-muted-foreground">
                  {b.correct}/{b.total} {tx("ses.benar2")}
                </p>
                <Progress
                  value={b.total ? (b.correct / b.total) * 100 : 0}
                  className="mt-1"
                />
              </div>
            ))}
          </div>
        )}
        {est && (
          <div className="space-y-2 rounded-md border p-3">
            <p className="font-medium">
              {tx("ses.scaleTitle", { max: est.max_per_section })}
            </p>
            <ul className="space-y-1">
              {est.sections.map((x) => (
                <li key={x.section}>
                  <span lang="ja">{x.section}</span>: {x.scaled_estimate}/
                  {est.max_per_section}{" "}
                  {x.meets_sectional_19 ? (
                    <Badge variant="secondary">
                      {tx("ses.aboveMin", { n: est.official_sectional_min })}
                    </Badge>
                  ) : (
                    <Badge variant="destructive">
                      {tx("ses.belowMin", { n: est.official_sectional_min })}
                    </Badge>
                  )}
                </li>
              ))}
            </ul>
            <p className="text-muted-foreground text-xs">
              {est.disclaimer} {tx("ses.passRule", { total: est.official_pass_total, min: est.official_sectional_min })}
            </p>
          </div>
        )}
        {hasUnverified && (
          <Alert>
            <AlertTriangle />
            <AlertDescription>
              {tx("ses.beberapa_soal_memakai_kunci_saran")}
            </AlertDescription>
          </Alert>
        )}
        <p className="text-muted-foreground">
          {tx("ses.telusuri_tiap_soal_di_bawah")}
        </p>
        <Button variant="outline" onClick={onRetry}>
          {tx("ses.mulai_sesi_baru")}
        </Button>
      </CardContent>
    </Card>
  );
}

// Waktu dinding untuk menghitung lama menjawab. Dipanggil hanya dari event handler dan effect.
function nowMs(): number {
  return Date.now();
}
