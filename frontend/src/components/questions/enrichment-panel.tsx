"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  BookmarkCheck,
  BookmarkPlus,
  Bot,
  Lightbulb,
  Loader2,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api";
import { enrichOutSchema, KEY_STATUS_LABEL } from "@/lib/ai-schemas";
import {
  cardBulkOutSchema,
  cardListSchema,
  type CardInput,
} from "@/lib/card-schemas";
import type { Explanation, QuestionDetail } from "@/lib/question-schemas";

type Vocab = {
  word: string;
  reading: string;
  meaning_id: string;
  note_id?: string | null;
};
type GrammarItem = {
  pattern: string;
  meaning_id: string;
  formula?: string;
  explanation_id: string;
  example_ja: string;
  example_id: string;
};
type KanjiItem = {
  character: string;
  onyomi: string[];
  kunyomi: string[];
  meaning_id: string;
  words: string[];
};
type Segment = { segment_ja: string; role_id: string };
type Pattern = { formula: string; breakdown: Segment[]; clue_id: string };
type ReadingGuide = {
  main_idea_id: string;
  paragraph_summaries: string[];
  question_focus_id: string;
  evidence_ja: string;
  evidence_id: string;
  signal_words: string[];
};
type OptionNote = { position: number; note_id: string };

const AI_KINDS = [
  "distractors",
  "sentence_analysis",
  "vocabulary",
  "grammar",
  "exam_strategy",
  "kanji",
];

const cardKey = (kind: string, term: string, reading = "") =>
  `${kind}|${term}|${reading}`;

function arr<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

function text(e: Explanation | undefined): string | null {
  const t = e?.content.text;
  return typeof t === "string" && t.trim() ? t : null;
}

export function EnrichmentPanel({
  question: q,
  onChanged,
}: {
  question: QuestionDetail;
  onChanged: (q: QuestionDetail) => void;
}) {
  const [busy, setBusy] = useState(false);
  const by = (kind: string) =>
    q.explanations.find((e) => e.kind === kind && e.language === "id");
  const has = AI_KINDS.some((k) => by(k));
  const stale = q.explanations.some(
    (e) => e.origin === "ai_generated" && e.content.stale === true,
  );
  const distractors = by("distractors");
  const keyStatus =
    typeof distractors?.content.key_status === "string"
      ? distractors.content.key_status
      : null;
  const aiPos =
    typeof distractors?.content.answer_position === "number"
      ? distractors.content.answer_position
      : null;
  const model = q.explanations.find(
    (e) => e.origin === "ai_generated",
  )?.llm_model;
  const vocab = arr<Vocab>(by("vocabulary")?.content.items);
  const kanji = arr<KanjiItem>(by("kanji")?.content.items);
  const analysis = by("sentence_analysis")?.content;
  const pattern = (analysis?.pattern ?? null) as Pattern | null;
  const guide = (analysis?.reading_guide ?? null) as ReadingGuide | null;
  const keyPoints = arr<string>(by("exam_strategy")?.content.key_points);
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    api(`/cards?source_question_id=${q.id}&limit=200`, cardListSchema)
      .then(
        (r) =>
          alive &&
          setSaved(
            new Set(r.items.map((c) => cardKey(c.kind, c.term, c.reading))),
          ),
      )
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [q.id]);

  const vocabCard = (v: Vocab): CardInput => ({
    kind: "vocabulary",
    term: v.word,
    reading: v.reading,
    meaning_id: v.meaning_id,
    details: v.note_id ? { note_id: v.note_id } : {},
    source_question_id: q.id,
    from_ai: true,
  });
  const kanjiCard = (k: KanjiItem): CardInput => ({
    kind: "kanji",
    term: k.character,
    reading: "",
    meaning_id: k.meaning_id,
    details: { onyomi: k.onyomi, kunyomi: k.kunyomi, words: k.words },
    source_question_id: q.id,
    from_ai: true,
  });

  async function save(cards: CardInput[]) {
    if (!cards.length) return;
    setSaving(true);
    try {
      const r = await api("/cards/bulk", cardBulkOutSchema, {
        method: "POST",
        body: { cards },
      });
      setSaved((prev) => {
        const next = new Set(prev);
        r.items.forEach((c) => next.add(cardKey(c.kind, c.term, c.reading)));
        return next;
      });
      toast.success(
        `${r.created} kartu baru${r.updated ? `, ${r.updated} diperbarui` : ""} di Kosakata & Kanji`,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menyimpan kartu");
    } finally {
      setSaving(false);
    }
  }
  const unsaved = [
    ...vocab
      .filter((v) => !saved.has(cardKey("vocabulary", v.word, v.reading)))
      .map(vocabCard),
    ...kanji
      .filter((k) => !saved.has(cardKey("kanji", k.character)))
      .map(kanjiCard),
  ];

  async function run() {
    setBusy(true);
    try {
      const r = await api(`/questions/${q.id}/enrich`, enrichOutSchema, {
        method: "POST",
      });
      onChanged(r.question);
      if (r.skipped_human_content?.length)
        toast.info(
          "Terjemahan/penjelasan yang kamu tulis sendiri tidak ditimpa AI.",
        );
      if (r.key_status === "conflict")
        toast.warning(
          "AI tidak setuju dengan kunci jawaban. Periksa soal ini.",
        );
      else toast.success("Penjelasan AI siap");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "AI gagal menjelaskan soal");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Sparkles className="size-4 text-violet-600" /> Penjelasan AI
        </CardTitle>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" asChild>
            <Link href={`/tutor?question=${q.id}`}>
              <Bot /> Tanya AI Tutor
            </Link>
          </Button>
          <Button size="sm" onClick={() => void run()} disabled={busy}>
            {busy ? (
              <Loader2 className="animate-spin" />
            ) : has ? (
              <RefreshCw />
            ) : (
              <Sparkles />
            )}
            {has ? "Buat ulang" : "Jelaskan dengan AI"}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {!has && !busy && (
          <p className="text-muted-foreground">
            AI akan menerjemahkan soal, menjelaskan tiap pilihan, kosakata,
            grammar, dan strategi. Hasilnya ditandai &quot;Dibuat AI&quot; dan
            tidak mengubah kunci jawaban.
          </p>
        )}
        {busy && (
          <p className="text-muted-foreground">
            AI sedang menganalisis soal, biasanya 10 sampai 30 detik...
          </p>
        )}
        {has && (
          <>
            <p className="text-muted-foreground text-xs">
              Dibuat AI{model ? ` (${model})` : ""}. Perlu ditinjau, bisa
              keliru.
            </p>
            {stale && (
              <Alert>
                <AlertTriangle />
                <AlertTitle>Penjelasan mungkin usang</AlertTitle>
                <AlertDescription>
                  Soal sudah diubah setelah penjelasan ini dibuat. Tekan Buat
                  ulang.
                </AlertDescription>
              </Alert>
            )}
            {keyStatus && keyStatus !== "agrees" && (
              <Alert
                variant={keyStatus === "conflict" ? "destructive" : "default"}
              >
                <AlertTriangle />
                <AlertTitle>
                  {KEY_STATUS_LABEL[keyStatus] ?? keyStatus}
                </AlertTitle>
                {aiPos && (
                  <AlertDescription>
                    Pilihan menurut AI: nomor {aiPos}.
                  </AlertDescription>
                )}
              </Alert>
            )}
            {pattern && (
              <div
                className="rounded-md border border-violet-200 bg-violet-50/50 p-3 dark:border-violet-900 dark:bg-violet-950/20"
                data-testid="sentence-pattern"
              >
                <h4 className="mb-1 font-medium">Pola kalimat</h4>
                <p className="font-medium" lang="ja">
                  {pattern.formula}
                </p>
                {pattern.breakdown.length > 0 && (
                  <table className="mt-2 w-full text-left">
                    <tbody>
                      {pattern.breakdown.map((b, i) => (
                        <tr key={i} className="border-b last:border-0">
                          <td
                            className="py-1 pr-3 align-top font-medium whitespace-nowrap"
                            lang="ja"
                          >
                            {b.segment_ja}
                          </td>
                          <td className="py-1">{b.role_id}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {pattern.clue_id && (
                  <p className="mt-2">
                    <span className="font-medium">Petunjuk jawaban: </span>
                    {pattern.clue_id}
                  </p>
                )}
              </div>
            )}
            {guide && (
              <div
                className="space-y-2 rounded-md border border-sky-200 bg-sky-50/50 p-3 dark:border-sky-900 dark:bg-sky-950/20"
                data-testid="reading-guide"
              >
                <h4 className="font-medium">Panduan membaca (dokkai)</h4>
                <p>
                  <span className="font-medium">Gagasan utama: </span>
                  {guide.main_idea_id}
                </p>
                {guide.paragraph_summaries.length > 0 && (
                  <ol className="list-decimal space-y-0.5 pl-5">
                    {guide.paragraph_summaries.map((p, i) => (
                      <li key={i}>{p}</li>
                    ))}
                  </ol>
                )}
                <p>
                  <span className="font-medium">Yang ditanyakan: </span>
                  {guide.question_focus_id}
                </p>
                {guide.evidence_ja && (
                  <blockquote className="border-l-2 border-sky-400 pl-3">
                    <p lang="ja">{guide.evidence_ja}</p>
                    <p className="text-muted-foreground">{guide.evidence_id}</p>
                  </blockquote>
                )}
                {guide.signal_words.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="font-medium">Kata penanda:</span>
                    {guide.signal_words.map((w) => (
                      <Badge key={w} variant="secondary" lang="ja">
                        {w}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            )}
            <Section
              title="Analisis kalimat"
              body={text(by("sentence_analysis"))}
            />
            {arr<OptionNote>(distractors?.content.options).length > 0 && (
              <div>
                <h4 className="mb-2 font-medium">Pembahasan tiap pilihan</h4>
                <ol className="space-y-2">
                  {arr<OptionNote>(distractors?.content.options).map((n) => {
                    const opt = q.options.find(
                      (o) => o.position === n.position,
                    );
                    return (
                      <li key={n.position} className="rounded-md border p-2">
                        <span className="font-medium" lang="ja">
                          {n.position}. {opt?.text_ja}
                        </span>
                        {opt?.is_correct && (
                          <Badge className="ml-2">Kunci</Badge>
                        )}
                        <p className="text-muted-foreground mt-1">
                          {n.note_id}
                        </p>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}
            {(vocab.length > 0 || kanji.length > 0) && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/50 p-2">
                <span className="text-muted-foreground text-xs">
                  Simpan kosakata dan kanji ke menu Kosakata &amp; Kanji untuk
                  dihafal dengan flashcard.
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={saving || unsaved.length === 0}
                  onClick={() => void save(unsaved)}
                  data-testid="save-all-cards"
                >
                  {unsaved.length === 0 ? <BookmarkCheck /> : <BookmarkPlus />}
                  {unsaved.length === 0
                    ? "Semua tersimpan"
                    : `Simpan semua (${unsaved.length})`}
                </Button>
              </div>
            )}
            {vocab.length > 0 && (
              <div>
                <h4 className="mb-2 font-medium">Kosakata</h4>
                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <tbody>
                      {vocab.map((v) => (
                        <tr key={v.word} className="border-b last:border-0">
                          <td className="py-1.5 pr-3 font-medium" lang="ja">
                            <ruby>
                              {v.word}
                              <rt>{v.reading}</rt>
                            </ruby>
                          </td>
                          <td className="py-1.5">
                            {v.meaning_id}
                            {v.note_id && (
                              <span className="text-muted-foreground block text-xs">
                                {v.note_id}
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 text-right">
                            <SaveButton
                              saved={saved.has(
                                cardKey("vocabulary", v.word, v.reading),
                              )}
                              disabled={saving}
                              onClick={() => void save([vocabCard(v)])}
                              label={v.word}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            {kanji.length > 0 && (
              <div>
                <h4 className="mb-2 font-medium">Kanji</h4>
                <div className="grid gap-2 sm:grid-cols-2">
                  {kanji.map((k) => (
                    <div
                      key={k.character}
                      className="flex gap-3 rounded-md border p-2"
                    >
                      <span className="text-3xl leading-none" lang="ja">
                        {k.character}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">{k.meaning_id}</p>
                        <p className="text-muted-foreground text-xs" lang="ja">
                          音 {k.onyomi.join("・") || "-"} / 訓{" "}
                          {k.kunyomi.join("・") || "-"}
                        </p>
                        {k.words.length > 0 && (
                          <p className="text-xs" lang="ja">
                            {k.words.join("、")}
                          </p>
                        )}
                      </div>
                      <SaveButton
                        saved={saved.has(cardKey("kanji", k.character))}
                        disabled={saving}
                        onClick={() => void save([kanjiCard(k)])}
                        label={k.character}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
            {arr<GrammarItem>(by("grammar")?.content.items).length > 0 && (
              <div>
                <h4 className="mb-2 font-medium">Grammar</h4>
                <div className="space-y-2">
                  {arr<GrammarItem>(by("grammar")?.content.items).map((g) => (
                    <div key={g.pattern} className="rounded-md border p-3">
                      <p>
                        <span className="font-medium" lang="ja">
                          {g.pattern}
                        </span>{" "}
                        <span className="text-muted-foreground">
                          {g.meaning_id}
                        </span>
                      </p>
                      {g.formula && (
                        <p
                          className="mt-1 rounded bg-muted px-2 py-1 font-mono text-xs"
                          lang="ja"
                        >
                          {g.formula}
                        </p>
                      )}
                      <p className="mt-1">{g.explanation_id}</p>
                      <p className="mt-1" lang="ja">
                        {g.example_ja}
                      </p>
                      <p className="text-muted-foreground">{g.example_id}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {keyPoints.length > 0 && (
              <div
                className="rounded-md border border-amber-200 bg-amber-50/50 p-3 dark:border-amber-900 dark:bg-amber-950/20"
                data-testid="key-points"
              >
                <h4 className="mb-1 flex items-center gap-1.5 font-medium">
                  <Lightbulb className="size-4 text-amber-600" /> Key point
                </h4>
                <ul className="list-disc space-y-0.5 pl-5">
                  {keyPoints.map((k, i) => (
                    <li key={i}>{k}</li>
                  ))}
                </ul>
              </div>
            )}
            <Section title="Strategi ujian" body={text(by("exam_strategy"))} />
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Section({ title, body }: { title: string; body: string | null }) {
  if (!body) return null;
  return (
    <div>
      <h4 className="mb-1 font-medium">{title}</h4>
      <p className="whitespace-pre-wrap">{body}</p>
    </div>
  );
}

function SaveButton({
  saved,
  disabled,
  onClick,
  label,
}: {
  saved: boolean;
  disabled: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <Button
      size="icon"
      variant="ghost"
      className="size-7 shrink-0"
      disabled={disabled || saved}
      onClick={onClick}
      aria-label={saved ? `${label} sudah tersimpan` : `Simpan ${label}`}
      title={saved ? "Sudah tersimpan" : "Simpan ke Kosakata & Kanji"}
    >
      {saved ? (
        <BookmarkCheck className="text-emerald-600" />
      ) : (
        <BookmarkPlus />
      )}
    </Button>
  );
}
