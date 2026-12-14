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
import { useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";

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
  const { t: tx } = useI18n();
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
        tx("ep.cardsSaved", { created: r.created, updated: r.updated ? tx("ep.cardsUpdated", { n: r.updated }) : "" }),
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("ep.gagal_menyimpan_kartu"));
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
          tx("ep.terjemahan_penjelasan_yang_kamu_tulis"),
        );
      if (r.key_status === "conflict")
        toast.warning(
          tx("ep.ai_tidak_setuju_dengan_kunci"),
        );
      else toast.success(tx("ep.penjelasan_ai_siap"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("ep.ai_gagal_menjelaskan_soal"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Sparkles className="size-4 text-violet-600" /> {tx("ep.penjelasan_ai")}
        </CardTitle>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" asChild>
            <Link href={`/tutor?question=${q.id}`}>
              <Bot /> {tx("ep.tanya_ai_tutor")}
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
            {has ? tx("ep.buat_ulang") : tx("ep.jelaskan_dengan_ai")}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {!has && !busy && (
          <p className="text-muted-foreground">
            {tx("ep.ai_akan_menerjemahkan_soal_menjelaskan")}
          </p>
        )}
        {busy && (
          <p className="text-muted-foreground">
            {tx("ep.ai_sedang_menganalisis_soal_biasanya")}
          </p>
        )}
        {has && (
          <>
            <p className="text-muted-foreground text-xs">
              {tx("ep.dibuat_ai")}{model ? ` (${model})` : ""}{tx("ep.perlu_ditinjau_bisa_keliru")}
            </p>
            {stale && (
              <Alert>
                <AlertTriangle />
                <AlertTitle>{tx("ep.penjelasan_mungkin_usang")}</AlertTitle>
                <AlertDescription>
                  {tx("ep.soal_sudah_diubah_setelah_penjelasan")}
                </AlertDescription>
              </Alert>
            )}
            {keyStatus && keyStatus !== "agrees" && (
              <Alert
                variant={keyStatus === "conflict" ? "destructive" : "default"}
              >
                <AlertTriangle />
                <AlertTitle>
                  {keyStatus in KEY_STATUS_LABEL ? tx(`enum.keyStatus.${keyStatus}` as I18nKey) : keyStatus}
                </AlertTitle>
                {aiPos && (
                  <AlertDescription>
                    {tx("ep.pilihan_menurut_ai_nomor")} {aiPos}.
                  </AlertDescription>
                )}
              </Alert>
            )}
            {pattern && (
              <div
                className="rounded-md border border-violet-200 bg-violet-50/50 p-3 dark:border-violet-900 dark:bg-violet-950/20"
                data-testid="sentence-pattern"
              >
                <h4 className="mb-1 font-medium">{tx("ep.pola_kalimat")}</h4>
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
                    <span className="font-medium">{tx("ep.petunjuk_jawaban")} </span>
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
                <h4 className="font-medium">{tx("ep.panduan_membaca_dokkai")}</h4>
                <p>
                  <span className="font-medium">{tx("ep.gagasan_utama")} </span>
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
                  <span className="font-medium">{tx("ep.yang_ditanyakan")} </span>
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
                    <span className="font-medium">{tx("ep.kata_penanda")}</span>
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
              title={tx("ep.analisis_kalimat")}
              body={text(by("sentence_analysis"))}
            />
            {arr<OptionNote>(distractors?.content.options).length > 0 && (
              <div>
                <h4 className="mb-2 font-medium">{tx("ep.pembahasan_tiap_pilihan")}</h4>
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
                          <Badge className="ml-2">{tx("ep.kunci")}</Badge>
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
                  {tx("ep.simpan_kosakata_dan_kanji_ke")}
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
                    ? tx("ep.semua_tersimpan")
                    : tx("ep.simpan_semua_length", { length: unsaved.length })}
                </Button>
              </div>
            )}
            {vocab.length > 0 && (
              <div>
                <h4 className="mb-2 font-medium">{tx("ep.kosakata")}</h4>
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
                <h4 className="mb-2 font-medium">{tx("ep.kanji")}</h4>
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
                <h4 className="mb-2 font-medium">{tx("ep.grammar")}</h4>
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
                  <Lightbulb className="size-4 text-amber-600" /> {tx("ep.key_point")}
                </h4>
                <ul className="list-disc space-y-0.5 pl-5">
                  {keyPoints.map((k, i) => (
                    <li key={i}>{k}</li>
                  ))}
                </ul>
              </div>
            )}
            <Section title={tx("ep.strategi_ujian")} body={text(by("exam_strategy"))} />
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
  const { t: tx } = useI18n();
  return (
    <Button
      size="icon"
      variant="ghost"
      className="size-7 shrink-0"
      disabled={disabled || saved}
      onClick={onClick}
      aria-label={saved ? tx("ep.label_sudah_tersimpan", { label }) : tx("ep.simpan_label", { label })}
      title={saved ? tx("ep.sudah_tersimpan") : tx("ep.simpan_ke_kosakata_kanji")}
    >
      {saved ? (
        <BookmarkCheck className="text-emerald-600" />
      ) : (
        <BookmarkPlus />
      )}
    </Button>
  );
}
