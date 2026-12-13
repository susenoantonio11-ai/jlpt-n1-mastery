"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Eye, Layers, PenLine, RotateCcw, Target, XCircle } from "lucide-react";
import { StrokeOrder } from "@/components/cards/stroke-order";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import {
  GRADES,
  levelLabel,
  notifyKanjiChanged,
  quizSchema,
  reviewOutSchema,
  shortMeaning,
  studyListSchema,
  type Grade,
  type KanjiFull,
  type KanjiQuiz,
} from "@/lib/kanji-library-schemas";
import { cn } from "@/lib/utils";
import { AiBadge, StatusPill } from "./kanji-detail-panel";

export type PracticeMode = "flashcard" | "quiz" | "writing";

async function sendReview(char: string, grade: Grade, mode: "flashcard" | "meaning" | "reading" | "writing") {
  const r = await api(`/kanji-library/kanji/${encodeURIComponent(char)}/review`, reviewOutSchema, { method: "POST", body: { grade, mode } });
  notifyKanjiChanged();
  return r;
}

function Pills<T extends string>({ value, options, onChange, label }: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o.v}
          type="button"
          role="radio"
          aria-checked={value === o.v}
          data-testid={`opt-${o.v}`}
          onClick={() => onChange(o.v)}
          className={cn(
            "rounded-full border px-3 py-1 text-xs font-medium transition-colors sm:text-sm",
            value === o.v ? "vk-red border-transparent text-white" : "border-[#f1d6cb] bg-white/85 hover:bg-white dark:border-white/10 dark:bg-white/10",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <p className="text-muted-foreground rounded-2xl border border-dashed p-6 text-center text-sm" data-testid="practice-empty">
      {text}
    </p>
  );
}

/** Kartu-kartu dari /kanji-library/study. Dipakai flashcard dan latihan menulis. */
function useStudyList(level: number, source: string, reloadKey: number) {
  const [state, setState] = useState<{ items: KanjiFull[]; due: number } | null>(null);
  useEffect(() => {
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- muat ulang saat filter berubah
    setState(null);
    api(`/kanji-library/study?level=${level}&source=${source}&limit=20`, studyListSchema)
      .then((r) => alive && setState({ items: r.items, due: r.total_due }))
      .catch((e) => {
        if (!alive) return;
        toast.error(e instanceof Error ? e.message : "Gagal memuat kartu");
        setState({ items: [], due: 0 });
      });
    return () => {
      alive = false;
    };
  }, [level, source, reloadKey]);
  return state;
}

function GradeButtons({ onGrade, disabled }: { onGrade: (g: Grade) => void; disabled: boolean }) {
  return (
    <div className="grid grid-cols-4 gap-2">
      {GRADES.map(({ g, label }) => (
        <Button key={g} variant="outline" disabled={disabled} data-testid={`grade-${g}`} onClick={() => onGrade(g)}>
          {label}
        </Button>
      ))}
    </div>
  );
}

const SOURCES = [
  { v: "due", label: "Jatuh tempo" },
  { v: "new", label: "Belum dipelajari" },
  { v: "bookmark", label: "Bookmark" },
  { v: "all", label: "Semua" },
] as const;
type Source = (typeof SOURCES)[number]["v"];

function Flashcards({ level }: { level: number }) {
  const [source, setSource] = useState<Source>("due");
  const [reload, setReload] = useState(0);
  const list = useStudyList(level, source, reload);
  const [i, setI] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset saat daftar baru dimuat
    setI(0);
    setFlipped(false);
    setDone(0);
  }, [list]);

  const grade = async (g: Grade) => {
    const k = list?.items[i];
    if (!k) return;
    setBusy(true);
    try {
      const r = await sendReview(k.character, g, "flashcard");
      if (r.auto_mastered) toast.success(`「${k.character}」 sekarang Sudah dikuasai`);
      setDone((d) => d + 1);
      setI((x) => x + 1);
      setFlipped(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menyimpan nilai");
    } finally {
      setBusy(false);
    }
  };

  const k = list?.items[i];
  return (
    <div className="space-y-4" data-testid="flashcards">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Pills label="Sumber kartu" value={source} options={[...SOURCES]} onChange={setSource} />
        {list && <span className="text-muted-foreground text-xs">{list.due} kartu jatuh tempo di {levelLabel(level)}</span>}
      </div>
      {!list ? (
        <Skeleton className="h-72 w-full rounded-3xl" />
      ) : !k ? (
        done > 0 ? (
          <div className="space-y-3 text-center">
            <p className="text-sm" data-testid="flashcard-done">
              Selesai, {done} kartu sudah dinilai.
            </p>
            <Button variant="outline" onClick={() => setReload((r) => r + 1)}>
              <RotateCcw className="size-4" /> Muat kartu lagi
            </Button>
          </div>
        ) : (
          <Empty text={source === "due" ? "Tidak ada kartu jatuh tempo. Pilih “Belum dipelajari” untuk mulai kanji baru." : "Tidak ada kanji untuk sumber ini."} />
        )
      ) : (
        <div className="mx-auto max-w-xl space-y-3">
          <p className="text-muted-foreground text-center text-xs">
            Kartu {i + 1} dari {list.items.length}
          </p>
          <button
            type="button"
            data-testid="flashcard"
            onClick={() => setFlipped((f) => !f)}
            className="bg-card flex min-h-64 w-full flex-col items-center justify-center gap-2 rounded-3xl border p-6 text-center shadow-sm"
          >
            <span lang="ja" className="font-serif-jp text-7xl sm:text-8xl">
              {k.character}
            </span>
            <StatusPill status={k.status} />
            {flipped ? (
              <div className="mt-2 space-y-1" data-testid="flashcard-back">
                <p className="text-lg font-semibold">
                  {shortMeaning(k, 3)} {k.meaning_id_origin === "ai_generated" && <AiBadge />}
                </p>
                {k.meaning_id && <p className="text-muted-foreground text-sm">{k.meanings_en.slice(0, 3).join(", ")}</p>}
                <p lang="ja" className="text-sm">
                  音 {k.onyomi.join("、") || "-"} · 訓 {k.kunyomi.join("、") || "-"}
                </p>
                {k.words[0] && (
                  <p className="text-muted-foreground text-xs" lang="ja">
                    {k.words[0].ja} ({k.words[0].reading}) {k.words[0].id ?? k.words[0].en}
                  </p>
                )}
              </div>
            ) : (
              <span className="text-muted-foreground mt-2 inline-flex items-center gap-1 text-xs">
                <Eye className="size-3" /> Ketuk untuk melihat arti dan bacaan
              </span>
            )}
          </button>
          {flipped && <GradeButtons onGrade={grade} disabled={busy} />}
        </div>
      )}
    </div>
  );
}

function Quiz({ level, initialSource }: { level: number; initialSource?: "wrong" }) {
  const [mode, setMode] = useState<"meaning" | "reading">("meaning");
  const [source, setSource] = useState<"all" | "wrong" | "bookmark" | "studied">(initialSource ?? "all");
  const [quiz, setQuiz] = useState<KanjiQuiz | null>(null);
  const [i, setI] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [score, setScore] = useState({ right: 0, wrong: [] as string[] });

  const load = useCallback(() => {
    setQuiz(null);
    setI(0);
    setPicked(null);
    setScore({ right: 0, wrong: [] });
    api(`/kanji-library/quiz?level=${level}&mode=${mode}&source=${source}&n=10`, quizSchema)
      .then(setQuiz)
      .catch((e) => {
        toast.error(e instanceof Error ? e.message : "Gagal memuat kuis");
        setQuiz({ questions: [], pool: 0 });
      });
  }, [level, mode, source]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- muat kuis baru saat pilihan berubah
    load();
  }, [load]);

  const q = quiz?.questions[i];
  const answer = (idx: number) => {
    if (!q || picked !== null) return;
    setPicked(idx);
    const ok = idx === q.answer_index;
    setScore((s) => (ok ? { ...s, right: s.right + 1 } : { ...s, wrong: [...s.wrong, q.character] }));
    // Jawaban salah = "Lupa" (kanji masuk Perlu diulang), benar = "Ingat"
    sendReview(q.character, ok ? "good" : "again", q.mode).catch(() => toast.error("Nilai kuis gagal disimpan"));
  };

  return (
    <div className="space-y-4" data-testid="quiz">
      <div className="flex flex-wrap items-center gap-3">
        <Pills
          label="Jenis kuis"
          value={mode}
          onChange={setMode}
          options={[
            { v: "meaning", label: "Tebak arti" },
            { v: "reading", label: "Tebak bacaan" },
          ]}
        />
        <Pills
          label="Sumber soal"
          value={source}
          onChange={setSource}
          options={[
            { v: "all", label: "Semua" },
            { v: "studied", label: "Sudah dipelajari" },
            { v: "wrong", label: "Perlu diulang" },
            { v: "bookmark", label: "Bookmark" },
          ]}
        />
      </div>
      {!quiz ? (
        <Skeleton className="h-72 w-full rounded-3xl" />
      ) : quiz.questions.length === 0 ? (
        <Empty text={source === "wrong" ? "Belum ada kanji yang perlu diulang. Bagus!" : "Belum ada kanji yang cocok untuk kuis ini."} />
      ) : !q ? (
        <div className="bg-card mx-auto max-w-xl space-y-3 rounded-3xl border p-6 text-center" data-testid="quiz-result">
          <p className="text-2xl font-bold">
            {score.right} / {quiz.questions.length} benar
          </p>
          {score.wrong.length > 0 && (
            <p className="text-sm">
              Perlu diulang:{" "}
              <span lang="ja" className="font-serif-jp text-lg">
                {score.wrong.join(" ")}
              </span>
            </p>
          )}
          <div className="flex justify-center gap-2">
            <Button variant="outline" onClick={load}>
              <RotateCcw className="size-4" /> Kuis baru
            </Button>
            {score.wrong.length > 0 && (
              <Button className="vk-red border-transparent text-white" onClick={() => setSource("wrong")} data-testid="quiz-review-wrong">
                Ulangi yang salah
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="bg-card mx-auto max-w-xl space-y-4 rounded-3xl border p-5 sm:p-6" data-testid="quiz-question">
          <div className="text-muted-foreground flex justify-between text-xs">
            <span>
              Soal {i + 1} / {quiz.questions.length}
            </span>
            <span>Benar {score.right}</span>
          </div>
          <div className="text-center">
            <p lang="ja" className="font-serif-jp text-7xl">
              {q.character}
            </p>
            <p className="mt-2 text-sm font-medium">{q.prompt}</p>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {q.options.map((o, idx) => {
              const state = picked === null ? null : idx === q.answer_index ? "right" : idx === picked ? "wrong" : null;
              return (
                <button
                  key={o + idx}
                  type="button"
                  data-testid={`quiz-option-${idx}`}
                  data-correct={idx === q.answer_index ? "1" : undefined}
                  disabled={picked !== null}
                  onClick={() => answer(idx)}
                  lang={q.mode === "reading" ? "ja" : undefined}
                  className={cn(
                    "flex items-center justify-between gap-2 rounded-2xl border px-4 py-3 text-left text-sm transition-colors",
                    state === "right" && "border-emerald-500 bg-emerald-50 dark:bg-emerald-900/30",
                    state === "wrong" && "border-red-500 bg-red-50 dark:bg-red-900/30",
                    !state && "bg-white/85 hover:border-[#bd252d] dark:bg-white/5",
                  )}
                >
                  {o}
                  {state === "right" && <CheckCircle2 className="size-4 text-emerald-600" />}
                  {state === "wrong" && <XCircle className="size-4 text-red-600" />}
                </button>
              );
            })}
          </div>
          {picked !== null && (
            <div className="flex items-center justify-between gap-2">
              <p className="text-muted-foreground text-xs" lang="ja">
                {q.hint}
              </p>
              <Button
                data-testid="quiz-next"
                className="vk-red border-transparent text-white"
                onClick={() => {
                  setI((x) => x + 1);
                  setPicked(null);
                }}
              >
                Lanjut
              </Button>
            </div>
          )}
        </div>
      )}
      {quiz && <p className="text-muted-foreground text-center text-[11px]">Pengecoh diambil dari kanji lain di level yang sama. Jawaban salah membuat kanji berstatus Perlu diulang.</p>}
    </div>
  );
}

function Writing({ level }: { level: number }) {
  const [source, setSource] = useState<Source>("all");
  const [reload, setReload] = useState(0);
  const list = useStudyList(level, source, reload);
  const [i, setI] = useState(0);
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset saat daftar baru dimuat
    setI(0);
    setReveal(false);
  }, [list]);

  const k = list?.items[i];
  const grade = async (g: Grade) => {
    if (!k) return;
    setBusy(true);
    try {
      await sendReview(k.character, g, "writing");
      setI((x) => x + 1);
      setReveal(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menyimpan nilai");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="writing">
      <Pills label="Sumber kanji" value={source} options={[...SOURCES]} onChange={setSource} />
      {!list ? (
        <Skeleton className="h-72 w-full rounded-3xl" />
      ) : !k ? (
        <div className="space-y-3 text-center">
          <Empty text="Tidak ada kanji lagi untuk sumber ini." />
          <Button variant="outline" onClick={() => setReload((r) => r + 1)}>
            <RotateCcw className="size-4" /> Muat ulang
          </Button>
        </div>
      ) : (
        <div className="bg-card mx-auto max-w-xl space-y-3 rounded-3xl border p-5">
          <p className="text-muted-foreground text-xs">
            Kanji {i + 1} dari {list.items.length}. Tulis kanji dengan arti dan bacaan ini, lalu cocokkan dengan urutan goresannya.
          </p>
          <div className="rounded-2xl bg-white/80 p-3 text-center dark:bg-white/5">
            <p className="text-lg font-semibold" data-testid="writing-prompt">
              {shortMeaning(k, 3)}
            </p>
            <p lang="ja" className="text-sm">
              音 {k.onyomi.join("、") || "-"} · 訓 {k.kunyomi.join("、") || "-"}
            </p>
          </div>
          {reveal ? (
            <>
              <StrokeOrder char={k.character} />
              <p className="text-center text-sm">Seberapa tepat tulisanmu?</p>
              <GradeButtons onGrade={grade} disabled={busy} />
            </>
          ) : (
            <Button className="vk-red w-full border-transparent text-white" onClick={() => setReveal(true)} data-testid="writing-reveal">
              <PenLine className="size-4" /> Lihat kanji dan latihan goresan
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export const PRACTICE_TABS: { key: PracticeMode; label: string; icon: typeof Layers }[] = [
  { key: "flashcard", label: "Flashcard", icon: Layers },
  { key: "quiz", label: "Kuis", icon: Target },
  { key: "writing", label: "Latihan menulis", icon: PenLine },
];

export function KanjiPractice({ mode, level, quizSource }: { mode: PracticeMode; level: number; quizSource?: "wrong" }) {
  if (mode === "quiz") return <Quiz key={`${level}-${quizSource}`} level={level} initialSource={quizSource} />;
  if (mode === "writing") return <Writing key={level} level={level} />;
  return <Flashcards key={level} level={level} />;
}
