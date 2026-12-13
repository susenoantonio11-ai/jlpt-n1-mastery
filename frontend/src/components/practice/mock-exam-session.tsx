"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cloud,
  CloudOff,
  Flag,
  Loader2,
  LogOut,
  RefreshCw,
  Send,
  SkipForward,
  XCircle,
} from "lucide-react";
import { CollectZone } from "@/components/collect/collect-provider";
import {
  FuriganaText,
  tokenArrayFrom,
} from "@/components/questions/japanese-text";
import { CategoryBadge } from "@/components/questions/badges";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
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
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { useAuth } from "@/components/auth/auth-provider";
import { api } from "@/lib/api";
import { CATEGORY_LABEL } from "@/lib/labels";
import {
  formatClock,
  sessionSchema,
  timerSchema,
  type Estimate,
  type MockTimer,
  type PracticeSession,
  type SessionItem,
} from "@/lib/practice-schemas";
import type { Category } from "@/lib/schemas";
import { cn } from "@/lib/utils";
import { QuestionBody } from "./session-player";

const TICK_MS = 15_000;
type Save = "idle" | "saving" | "saved" | "error";

export function MockExamSession() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [s, setS] = useState<PracticeSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [save, setSave] = useState<Save>("idle");
  const [confirm, setConfirm] = useState<null | "section" | "finish">(null);
  const [busy, setBusy] = useState(false);
  const shownAt = useRef(0);
  const ticking = useRef(false);

  const apply = useCallback((next: PracticeSession) => {
    setS(next);
    setRemaining(next.timer?.remaining_seconds ?? null);
  }, []);

  const reload = useCallback(async () => {
    const r = await api(`/practice/sessions/${id}`, sessionSchema);
    apply(r);
    return r;
  }, [id, apply]);

  // Buka/lanjutkan: resume = waktu selama pergi tidak dihitung
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await api(`/practice/sessions/${id}`, sessionSchema);
        if (!r.timer) {
          router.replace(`/practice/session/${id}`); // mock lama tanpa timer per bagian
          return;
        }
        if (r.status === "in_progress") {
          await api(`/practice/sessions/${id}/tick`, timerSchema, {
            method: "POST",
            body: { resume: true },
          });
        }
        const fresh = await api(`/practice/sessions/${id}`, sessionSchema);
        if (!alive) return;
        apply(fresh);
        const cur = fresh.timer?.sections[fresh.timer.current]?.key;
        const first = fresh.items.findIndex(
          (x) => x.section === cur && !x.answer?.selected_option_id,
        );
        const firstOfSection = fresh.items.findIndex((x) => x.section === cur);
        setIdx(
          fresh.status === "in_progress"
            ? first >= 0
              ? first
              : Math.max(0, firstOfSection)
            : 0,
        );
      } catch (e) {
        if (alive)
          setError(e instanceof Error ? e.message : "Gagal memuat ujian");
      }
    })();
    return () => {
      alive = false;
    };
  }, [id, apply, router]);

  const inProgress = s?.status === "in_progress";
  const sectionIdx = s?.timer?.current ?? 0;

  const tick = useCallback(
    async (keepalive = false) => {
      if (ticking.current) return;
      ticking.current = true;
      try {
        const t: MockTimer = await api(
          `/practice/sessions/${id}/tick`,
          timerSchema,
          { method: "POST", body: {}, keepalive },
        );
        setRemaining(t.remaining_seconds);
        // Bagian berganti atau ujian selesai karena waktu habis: muat ulang semua
        if (t.status !== "in_progress" || t.current !== sectionIdx) {
          if (t.status !== "in_progress")
            toast.warning("Waktu habis. Ujian dikumpulkan otomatis.");
          else
            toast.info("Waktu bagian ini habis. Lanjut ke bagian berikutnya.");
          const r = await reload();
          const cur = r.timer?.sections[r.timer.current]?.key;
          setIdx(
            Math.max(
              0,
              r.items.findIndex((x) => x.section === cur),
            ),
          );
        }
      } catch {
        /* jaringan putus: timer server berhenti sendiri setelah 30 detik */
      } finally {
        ticking.current = false;
      }
    },
    [id, sectionIdx, reload],
  );

  // Detak berkala + simpan saat tab disembunyikan/ditutup
  useEffect(() => {
    if (!inProgress) return;
    const iv = setInterval(() => void tick(), TICK_MS);
    const onHide = () => {
      if (document.visibilityState === "hidden") void tick(true);
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      clearInterval(iv);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [inProgress, tick]);

  // Hitung mundur tampilan, server tetap pemegang waktu sebenarnya
  useEffect(() => {
    if (!inProgress || remaining === null) return;
    if (remaining <= 0) {
      // Minta server memindahkan bagian. Diulang tiap 2 detik sampai server mencatat waktunya habis.
      const iv = setInterval(() => void tick(), 2000);
      const first = setTimeout(() => void tick(), 0);
      return () => {
        clearInterval(iv);
        clearTimeout(first);
      };
    }
    const t = setTimeout(
      () => setRemaining((r) => (r === null ? r : r - 1)),
      1000,
    );
    return () => clearTimeout(t);
  }, [remaining, inProgress, tick]);

  useEffect(() => {
    shownAt.current = performance.now();
  }, [idx]);

  const sectionKey = s?.timer?.sections[sectionIdx]?.key;
  const sectionItems = useMemo(
    () =>
      s
        ? s.items
            .map((it, i) => ({ it, i }))
            .filter(({ it }) => !inProgress || it.section === sectionKey)
        : [],
    [s, inProgress, sectionKey],
  );

  async function choose(it: SessionItem, optionId: string) {
    if (!inProgress) return;
    setSave("saving");
    // Tampilan langsung berubah, server menyimpan setiap perubahan
    setS(
      (cur) =>
        cur && {
          ...cur,
          items: cur.items.map((x) =>
            x.question_id === it.question_id
              ? {
                  ...x,
                  answer: {
                    selected_option_id: optionId,
                    is_correct: null,
                    correct_option_id: null,
                  },
                }
              : x,
          ),
        },
    );
    try {
      const next = await api(
        `/practice/sessions/${id}/answers`,
        sessionSchema,
        {
          method: "POST",
          body: {
            question_id: it.question_id,
            option_id: optionId,
            time_spent_ms: Math.round(performance.now() - shownAt.current),
          },
        },
      );
      apply(next);
      setSave("saved");
      shownAt.current = performance.now();
    } catch (e) {
      setSave("error");
      toast.error(e instanceof Error ? e.message : "Jawaban gagal disimpan");
      reload().catch(() => undefined);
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
      toast.error(e instanceof Error ? e.message : "Gagal menandai soal");
    }
  }

  async function nextSection() {
    setBusy(true);
    try {
      const r = await api(
        `/practice/sessions/${id}/next-section`,
        sessionSchema,
        { method: "POST" },
      );
      apply(r);
      setConfirm(null);
      const cur = r.timer?.sections[r.timer.current]?.key;
      setIdx(
        r.status === "in_progress"
          ? Math.max(
              0,
              r.items.findIndex((x) => x.section === cur),
            )
          : 0,
      );
      window.scrollTo({ top: 0 });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal pindah bagian");
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    setBusy(true);
    try {
      apply(
        await api(`/practice/sessions/${id}/submit`, sessionSchema, {
          method: "POST",
        }),
      );
      setConfirm(null);
      setIdx(0);
      window.scrollTo({ top: 0 });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menyelesaikan ujian");
    } finally {
      setBusy(false);
    }
  }

  if (error)
    return (
      <div className="manabi-glass manabi-omatsuri manabi-samurai relative">
        <SceneBackdrop theme="samurai" />
        <Alert variant="destructive" className="bg-card max-w-xl">
          <AlertTitle>Ujian tidak bisa dibuka</AlertTitle>
          <AlertDescription className="space-y-2">
            <p>{error}</p>
            <Button size="sm" variant="outline" asChild>
              <Link href="/mock-exam">Kembali ke Mock Examination</Link>
            </Button>
          </AlertDescription>
        </Alert>
      </div>
    );
  if (!s || !s.timer)
    return (
      <div className="manabi-glass manabi-omatsuri manabi-samurai relative">
        <SceneBackdrop theme="samurai" />
        <Skeleton className="h-96 w-full max-w-5xl" />
      </div>
    );

  const level = Number(s.config.level ?? 1);
  const item = s.items[idx];
  const timer = s.timer;
  const sec = timer.sections[sectionIdx];
  const isLastSection = sectionIdx >= timer.sections.length - 1;
  const answeredInSection = sectionItems.filter(
    ({ it }) => it.answer?.selected_option_id,
  ).length;
  const unansweredTotal = s.items.filter(
    (x) => !x.answer?.selected_option_id,
  ).length;
  const posInList = sectionItems.findIndex(({ i }) => i === idx);

  return (
    <div className="manabi-glass manabi-omatsuri manabi-samurai relative">
      <SceneBackdrop theme="samurai" />
      <div className="w-full max-w-[1100px]">
        {/* Header: level, bagian, timer */}
        <header className="mb-4 flex flex-wrap items-center justify-between gap-3 bg-card rounded-3xl border px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <p className="text-muted-foreground text-xs">
              Mock Examination <span lang="ja">模擬試験</span> · JLPT N{level}
            </p>
            <h1
              className="truncate text-lg font-bold text-[#a3172a] sm:text-2xl dark:text-[#ffb3b9]"
              lang="ja"
            >
              {inProgress ? sec.title : "Hasil Ujian"}
            </h1>
          </div>
          <div className="flex items-center gap-2">
            {inProgress && (
              <>
                <SaveBadge state={save} />
                <span
                  className={cn(
                    "flex items-center gap-1.5 rounded-full px-3.5 py-1.5 font-mono text-lg font-bold tabular-nums",
                    remaining !== null && remaining < 300
                      ? "vk-red text-white"
                      : "border bg-white/90 text-[#30202a] dark:bg-white/10 dark:text-white",
                  )}
                  aria-label="Sisa waktu bagian ini"
                  data-testid="section-timer"
                >
                  <Clock className="size-4" aria-hidden />{" "}
                  {formatClock(Math.max(0, remaining ?? 0))}
                </span>
              </>
            )}
            <Button
              variant="outline"
              size="sm"
              asChild
              className="rounded-full"
            >
              <Link href="/mock-exam">
                <LogOut /> {inProgress ? "Keluar (tersimpan)" : "Kembali"}
              </Link>
            </Button>
          </div>
        </header>

        {/* Langkah bagian */}
        <ol className="mb-4 flex flex-wrap gap-2" aria-label="Bagian ujian">
          {timer.sections.map((x, i) => (
            <li
              key={x.key}
              className={cn(
                "bg-card flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs",
                inProgress &&
                  i === sectionIdx &&
                  "border-primary ring-primary ring-1",
                x.status === "done" && "opacity-75",
              )}
            >
              <span className="bg-accent text-accent-foreground grid size-5 place-items-center rounded-full text-[10px] font-bold">
                {i + 1}
              </span>
              <span lang="ja" className="font-medium">
                {x.title}
              </span>
              <span className="text-muted-foreground tabular-nums">
                {x.status === "done"
                  ? `selesai · ${Math.round(x.used_s / 60)}/${Math.round(x.limit_s / 60)} mnt`
                  : `${Math.round(x.limit_s / 60)} mnt`}
              </span>
            </li>
          ))}
        </ol>

        {!inProgress && <MockResult s={s} onUpdate={apply} />}

        {item && (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
            <QuestionCard
              s={s}
              item={item}
              number={inProgress ? posInList + 1 : idx + 1}
              total={inProgress ? sectionItems.length : s.items.length}
              inProgress={!!inProgress}
              onChoose={(o) => void choose(item, o)}
              onMark={() => void toggleMark(item)}
              onPrev={() => setIdx(sectionItems[posInList - 1]?.i ?? idx)}
              onNext={() => setIdx(sectionItems[posInList + 1]?.i ?? idx)}
              hasPrev={posInList > 0}
              hasNext={posInList < sectionItems.length - 1}
            />

            <aside
              className="bg-card h-fit space-y-3 rounded-2xl border p-4 lg:sticky lg:top-20"
              aria-label="Navigasi soal"
            >
              <p className="text-sm font-semibold">
                {inProgress
                  ? `${answeredInSection}/${sectionItems.length} dijawab di bagian ini`
                  : `${s.answered}/${s.total_questions} dijawab`}
              </p>
              <Progress
                value={
                  (answeredInSection / Math.max(1, sectionItems.length)) * 100
                }
              />
              <div
                className="grid grid-cols-6 gap-1.5"
                role="list"
                data-testid="question-nav"
              >
                {sectionItems.map(({ it, i }, n) => {
                  const done = !!it.answer?.selected_option_id;
                  const tone = it.revealed
                    ? it.answer?.is_correct
                      ? "bg-emerald-500 text-white"
                      : "bg-red-500 text-white"
                    : done
                      ? "bg-primary text-primary-foreground"
                      : "bg-background/80 border";
                  return (
                    <button
                      key={it.question_id}
                      type="button"
                      role="listitem"
                      onClick={() => setIdx(i)}
                      aria-label={`Soal ${n + 1}${done ? ", sudah dijawab" : ""}${it.marked ? ", ditandai" : ""}`}
                      aria-current={i === idx}
                      className={cn(
                        "relative aspect-square rounded-md text-xs font-semibold tabular-nums",
                        tone,
                        i === idx &&
                          "ring-2 ring-[#30202a] ring-offset-1 dark:ring-white",
                      )}
                    >
                      {inProgress ? n + 1 : it.position}
                      {it.marked && (
                        <span
                          className="absolute -top-1 -right-1 size-2.5 rounded-full bg-amber-500"
                          aria-hidden
                        />
                      )}
                    </button>
                  );
                })}
              </div>
              <div className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                <span className="flex items-center gap-1">
                  <span className="bg-primary size-2.5 rounded-sm" /> Dijawab
                </span>
                <span className="flex items-center gap-1">
                  <span className="size-2.5 rounded-sm border" /> Belum
                </span>
                <span className="flex items-center gap-1">
                  <span className="size-2.5 rounded-full bg-amber-500" />{" "}
                  Ditandai
                </span>
              </div>
              {inProgress && (
                <div className="space-y-2 pt-1">
                  {!isLastSection && (
                    <Button
                      variant="outline"
                      className="w-full"
                      onClick={() => setConfirm("section")}
                      disabled={busy}
                    >
                      <SkipForward /> Selesai bagian ini
                    </Button>
                  )}
                  <Button
                    className="samurai-primary w-full"
                    onClick={() => setConfirm("finish")}
                    disabled={busy}
                  >
                    <Send /> Selesaikan ujian
                  </Button>
                  <p className="text-muted-foreground text-[11px]">
                    Jawaban tersimpan setiap kali dipilih. Bila keluar, timer
                    berhenti dan ujian bisa dilanjutkan.
                  </p>
                </div>
              )}
            </aside>
          </div>
        )}
      </div>

      <Dialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {confirm === "section"
                ? "Selesaikan bagian ini?"
                : "Selesaikan ujian sekarang?"}
            </DialogTitle>
            <DialogDescription>
              {confirm === "section"
                ? `${sectionItems.length - answeredInSection} soal di bagian ini belum dijawab. Setelah pindah, bagian ini tidak bisa dibuka lagi (seperti ujian asli).`
                : `${unansweredTotal} soal belum dijawab${isLastSection ? "" : ", termasuk bagian yang belum dikerjakan"}. Jawaban akan dikoreksi dengan kunci tersimpan dan ujian tidak bisa dilanjutkan.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)}>
              Batal
            </Button>
            <Button
              onClick={() =>
                void (confirm === "section" ? nextSection() : finish())
              }
              disabled={busy}
            >
              {busy && <Loader2 className="animate-spin" />}{" "}
              {confirm === "section"
                ? "Lanjut ke bagian berikutnya"
                : "Selesaikan ujian"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SaveBadge({ state }: { state: Save }) {
  if (state === "idle") return null;
  return (
    <span
      className="text-muted-foreground hidden items-center gap-1 text-xs sm:flex"
      aria-live="polite"
    >
      {state === "saving" ? (
        <>
          <Loader2 className="size-3.5 animate-spin" /> Menyimpan
        </>
      ) : state === "saved" ? (
        <>
          <Cloud className="size-3.5" /> Tersimpan
        </>
      ) : (
        <>
          <CloudOff className="size-3.5" /> Gagal simpan
        </>
      )}
    </span>
  );
}

function QuestionCard({
  s,
  item,
  number,
  total,
  inProgress,
  onChoose,
  onMark,
  onPrev,
  onNext,
  hasPrev,
  hasNext,
}: {
  s: PracticeSession;
  item: SessionItem;
  number: number;
  total: number;
  inProgress: boolean;
  onChoose: (optionId: string) => void;
  onMark: () => void;
  onPrev: () => void;
  onNext: () => void;
  hasPrev: boolean;
  hasNext: boolean;
}) {
  const { user } = useAuth();
  const [furigana, setFurigana] = useState(
    user?.settings?.show_furigana ?? true,
  );
  return (
    <section
      className="bg-card rounded-2xl border p-4 sm:p-6"
      aria-label={`Soal ${number}`}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="samurai-primary rounded-lg px-2.5 py-1 text-sm font-bold text-white tabular-nums">
            {number}/{total}
          </span>
          <CategoryBadge category={item.category} />
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <Switch
              id="mfuri"
              checked={furigana}
              onCheckedChange={setFurigana}
            />
            <Label htmlFor="mfuri" className="text-xs">
              Furigana
            </Label>
          </div>
          {inProgress && (
            <Button
              size="sm"
              variant={item.marked ? "default" : "outline"}
              onClick={onMark}
              aria-pressed={item.marked}
            >
              <Flag /> {item.marked ? "Ditandai" : "Tandai"}
            </Button>
          )}
        </div>
      </div>
      <div className={cn("space-y-4", !furigana && "furigana-hidden")}>
        <CollectZone
          className="space-y-4"
          source={{
            module: item.category === "reading" ? "reading" : "practice",
            questionId: item.question_id,
          }}
        >
          {item.category === "listening" && !item.audio_asset_id && (
            <p className="text-sm text-amber-700">
              Audio soal ini tidak tersedia.
            </p>
          )}
          <QuestionBody item={item} />
          <ol className="space-y-2" aria-label="Pilihan jawaban">
            {item.options.map((o, i) => {
              const selected = item.answer?.selected_option_id === o.id;
              const isCorrect =
                item.revealed && item.answer?.correct_option_id === o.id;
              const isWrong = item.revealed && selected && !isCorrect;
              const tokens = tokenArrayFrom(
                (item.furigana?.options as unknown[] | undefined)?.[i],
              );
              return (
                <li key={o.id}>
                  <button
                    type="button"
                    disabled={!inProgress}
                    onClick={() => onChoose(o.id)}
                    aria-pressed={selected}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors disabled:cursor-default",
                      isCorrect
                        ? "border-emerald-500 bg-emerald-500/10"
                        : isWrong
                          ? "border-red-500 bg-red-500/10"
                          : selected
                            ? "border-primary bg-accent"
                            : "bg-background/70 hover:bg-accent/60",
                    )}
                  >
                    <span
                      className={cn(
                        "grid size-6 shrink-0 place-items-center rounded-full border text-xs font-bold",
                        selected &&
                          "border-primary bg-primary text-primary-foreground",
                      )}
                    >
                      {o.position}
                    </span>
                    <span lang="ja" className="flex-1 text-base leading-loose">
                      {tokens ? (
                        <FuriganaText tokens={tokens} inline />
                      ) : (
                        o.text_ja
                      )}
                    </span>
                    {isCorrect && (
                      <CheckCircle2
                        className="size-5 text-emerald-600"
                        aria-label="Kunci"
                      />
                    )}
                    {isWrong && (
                      <XCircle
                        className="size-5 text-red-600"
                        aria-label="Salah"
                      />
                    )}
                  </button>
                </li>
              );
            })}
          </ol>
          {item.revealed && (
            <div className="bg-background/60 space-y-2 rounded-xl border p-3 text-sm">
              <p className="font-semibold">
                {!item.answer?.selected_option_id
                  ? "Tidak dijawab"
                  : item.answer.is_correct
                    ? "Benar"
                    : "Salah"}
                {item.answer_origin === "ai_suggested" && (
                  <span className="ml-2 text-xs font-normal text-violet-700">
                    Kunci masih saran AI (belum diverifikasi)
                  </span>
                )}
              </p>
              {item.translation_id && (
                <p className="text-muted-foreground">{item.translation_id}</p>
              )}
              {item.explanation && (
                <p className="whitespace-pre-wrap">{item.explanation}</p>
              )}
              {item.transcript_ja && (
                <details>
                  <summary className="cursor-pointer">Skrip audio</summary>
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
                Buka pembahasan lengkap {item.code}
              </Link>
            </div>
          )}
        </CollectZone>
        <div className="flex items-center justify-between gap-2">
          <Button variant="outline" disabled={!hasPrev} onClick={onPrev}>
            <ChevronLeft /> Sebelumnya
          </Button>
          <Button
            variant={item.answer?.selected_option_id ? "default" : "outline"}
            disabled={!hasNext}
            onClick={onNext}
          >
            Selanjutnya <ChevronRight />
          </Button>
        </div>
      </div>
      {s.status === "in_progress" && item.category === "listening" && (
        <p className="text-muted-foreground mt-3 text-xs">
          Skrip audio baru terlihat setelah ujian selesai.
        </p>
      )}
    </section>
  );
}

const VERDICT = {
  pass: {
    ja: "合格",
    id: "Lulus (estimasi)",
    c: "from-[#5f8a63] to-[#4a7350]",
  },
  fail: {
    ja: "不合格",
    id: "Tidak lulus (estimasi)",
    c: "from-[#bd252d] to-[#a3172a]",
  },
  undetermined: {
    ja: "判定不可",
    id: "Belum bisa ditentukan",
    c: "from-[#78676a] to-[#665b55]",
  },
} as const;

function MockResult({
  s,
  onUpdate,
}: {
  s: PracticeSession;
  onUpdate: (s: PracticeSession) => void;
}) {
  const est = s.estimated_result as Estimate | null;
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const autoAsked = useRef(false);
  const wantAi = s.config.ai_analysis !== false;

  const runAi = useCallback(async () => {
    setAiBusy(true);
    setAiError(null);
    try {
      onUpdate(
        await api(`/practice/sessions/${s.id}/analysis`, sessionSchema, {
          method: "POST",
        }),
      );
    } catch (e) {
      setAiError(e instanceof Error ? e.message : "Analisis AI gagal");
    } finally {
      setAiBusy(false);
    }
  }, [s.id, onUpdate]);

  useEffect(() => {
    if (
      !est ||
      est.ai ||
      !wantAi ||
      autoAsked.current ||
      s.status === "abandoned"
    )
      return;
    autoAsked.current = true;
    void runAi();
  }, [est, wantAi, runAi, s.status]);

  if (s.status === "abandoned")
    return (
      <Alert className="bg-card mb-4">
        <AlertTitle>Ujian ditinggalkan</AlertTitle>
        <AlertDescription>
          Tidak ada hasil penilaian untuk ujian ini.
        </AlertDescription>
      </Alert>
    );
  if (!est || est.version !== 2) return null;
  const v = VERDICT[est.verdict ?? "undetermined"];
  const cats = (s.breakdown ?? []).filter((b) => b.total > 0);

  return (
    <div
      id="analisis"
      className="mb-4 scroll-mt-20 space-y-4"
      data-testid="mock-result"
    >
      <section className="bg-card grid gap-4 rounded-2xl border p-4 sm:p-6 md:grid-cols-[220px_minmax(0,1fr)]">
        <div
          className={cn(
            "flex flex-col items-center justify-center rounded-2xl bg-gradient-to-br p-5 text-white",
            v.c,
          )}
        >
          <p
            lang="ja"
            className="font-serif-jp text-5xl font-bold"
            data-testid="verdict"
          >
            {v.ja}
          </p>
          <p className="mt-1 text-sm text-white/90">{v.id}</p>
          <p className="mt-3 text-3xl font-bold tabular-nums">
            {est.total_estimate}
            <span className="text-base font-medium text-white/80">
              {" "}
              / {est.total_max}
            </span>
          </p>
          <p className="text-xs text-white/85">
            Minimal lulus {est.pass_total}/180
          </p>
        </div>
        <div className="min-w-0 space-y-3">
          <h2 className="font-bold">Skor per bagian (estimasi)</h2>
          {est.sections.map((x) => {
            const pct =
              x.max && x.scaled_estimate !== null
                ? (x.scaled_estimate / x.max) * 100
                : 0;
            const minPct = x.max ? ((x.min ?? 0) / x.max) * 100 : 0;
            return (
              <div key={x.key ?? x.section}>
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <span lang="ja" className="font-medium">
                    {x.section}
                  </span>
                  {x.tested ? (
                    <span className="tabular-nums">
                      <b>{x.scaled_estimate}</b>/{x.max} · min {x.min} ·{" "}
                      <span
                        className={
                          x.meets_min ? "text-emerald-700" : "text-[#bd252d]"
                        }
                      >
                        {x.meets_min ? "memenuhi" : "di bawah minimal"}
                      </span>{" "}
                      <span className="text-muted-foreground">
                        ({x.correct}/{x.total} benar)
                      </span>
                    </span>
                  ) : (
                    <span className="text-muted-foreground text-xs">
                      tidak diujikan
                    </span>
                  )}
                </div>
                <div
                  className="bg-muted relative mt-1 h-2.5 overflow-hidden rounded-full"
                  aria-hidden
                >
                  <div
                    className={cn(
                      "h-full rounded-full",
                      x.meets_min ? "bg-emerald-500" : "bg-[#bd252d]",
                    )}
                    style={{ width: `${pct}%` }}
                  />
                  {x.tested && (
                    <div
                      className="absolute top-0 h-full w-0.5 bg-[#30202a]/60"
                      style={{ left: `${minPct}%` }}
                    />
                  )}
                </div>
              </div>
            );
          })}
          {!est.all_sections_tested && (
            <p className="text-muted-foreground flex items-start gap-1.5 text-xs">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              Tidak semua bagian skor diujikan, jadi status lulus total tidak
              bisa ditentukan (kecuali ada bagian di bawah minimal).
            </p>
          )}
          <p className="text-muted-foreground text-xs">{est.disclaimer}</p>
        </div>
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="bg-card rounded-2xl border p-4">
          <h2 className="mb-2 font-bold">Per kategori</h2>
          <ul className="space-y-1.5 text-sm">
            {cats.map((b) => {
              const pct = Math.round((b.correct / b.total) * 100);
              return (
                <li key={b.category} className="flex items-center gap-2">
                  <span className="w-24 shrink-0">
                    {CATEGORY_LABEL[b.category as Category]?.ja ?? b.category}{" "}
                    {b.category === est.weakest_category && (
                      <span className="text-[10px] font-bold text-[#bd252d]">
                        terlemah
                      </span>
                    )}
                  </span>
                  <Progress value={pct} className="flex-1" />
                  <span className="w-20 text-right tabular-nums">
                    {b.correct}/{b.total} ({pct}%)
                  </span>
                </li>
              );
            })}
          </ul>
          {!!est.recommendations?.length && (
            <>
              <h3 className="mt-4 mb-2 text-sm font-bold">
                Rekomendasi latihan
              </h3>
              <ul className="space-y-2 text-sm">
                {est.recommendations.map((r) => (
                  <li
                    key={r.category}
                    className="bg-background/60 rounded-xl border p-2.5"
                  >
                    <Link
                      href={r.href}
                      className="text-primary font-semibold hover:underline"
                    >
                      {r.title}
                    </Link>
                    <p className="text-muted-foreground text-xs">
                      {r.detail} (akurasi {r.accuracy_pct}%)
                    </p>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section
          className="bg-card rounded-2xl border p-4"
          aria-live="polite"
          data-testid="ai-analysis"
        >
          <h2 className="mb-2 flex items-center gap-2 font-bold">
            <Bot className="size-5" /> Analisis AI Agent
          </h2>
          {est.ai ? (
            <div className="space-y-3 text-sm">
              <p>{est.ai.summary}</p>
              {!!est.ai.strengths.length && (
                <div>
                  <p className="text-xs font-semibold text-emerald-700">
                    Kekuatan
                  </p>
                  <ul className="list-disc pl-5">
                    {est.ai.strengths.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                </div>
              )}
              {!!est.ai.weaknesses.length && (
                <div>
                  <p className="text-xs font-semibold text-[#bd252d]">
                    Kelemahan
                  </p>
                  <ul className="list-disc pl-5">
                    {est.ai.weaknesses.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                </div>
              )}
              {!!est.ai.recommendations.length && (
                <div>
                  <p className="text-xs font-semibold">Rekomendasi AI</p>
                  <ol className="list-decimal space-y-1 pl-5">
                    {est.ai.recommendations.map((r) => (
                      <li key={r.title}>
                        <b>{r.title}</b>: {r.detail}
                      </li>
                    ))}
                  </ol>
                </div>
              )}
              <p className="text-muted-foreground text-[11px]">
                Ditulis AI ({est.ai.model}) dari hasil koreksi kunci tersimpan.
                AI tidak mengubah skor maupun kunci.
              </p>
            </div>
          ) : aiBusy ? (
            <div className="text-muted-foreground flex items-center gap-2 text-sm">
              <Loader2 className="size-4 animate-spin" /> AI sedang menganalisis
              hasil...
            </div>
          ) : (
            <div className="space-y-2 text-sm">
              {aiError && <p className="text-destructive">{aiError}</p>}
              <p className="text-muted-foreground">
                {wantAi
                  ? "Analisis belum tersedia."
                  : "Analisis AI dimatikan saat ujian dibuat."}
              </p>
              <Button size="sm" variant="outline" onClick={() => void runAi()}>
                <RefreshCw /> {aiError ? "Coba lagi" : "Buat analisis AI"}
              </Button>
            </div>
          )}
        </section>
      </div>
      <p className="text-muted-foreground text-xs">
        Pembahasan per soal ada di bawah. Pilih nomor soal di panel kanan.
      </p>
    </div>
  );
}
