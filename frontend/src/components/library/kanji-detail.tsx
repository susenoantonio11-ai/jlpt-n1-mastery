"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowLeftRight,
  BookmarkCheck,
  BookmarkPlus,
  BookOpen,
  GraduationCap,
  Lightbulb,
  Link2,
  Loader2,
  MessageSquareText,
  Sparkles,
  Star,
  Volume2,
  Zap,
} from "lucide-react";
import { FuriganaText } from "@/components/questions/japanese-text";
import { CollectZone } from "@/components/collect/collect-provider";
import { CollectionPanel } from "@/components/collect/collection-panel";
import { COLLECT_SAVED_EVENT } from "@/lib/collect-schemas";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/lib/api";
import { cardSchema } from "@/lib/card-schemas";
import { kanjiDetailSchema, type KanjiDetail, type KanjiNote } from "@/lib/library-schemas";
import { cn } from "@/lib/utils";
import { OriginTag, QuestionLinks } from "./library-bits";

const GRADE_LABEL: Record<number, string> = { 8: "Jouyou (SMP)", 9: "Jinmeiyou", 10: "Jinmeiyou" };

function AiNote() {
  return (
    <Badge variant="outline" className="border-amber-400 text-amber-700">
      Dibuat AI, perlu dicek
    </Badge>
  );
}

function Section({ icon, title, children, aside }: { icon: ReactNode; title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <Card className="gap-3 py-4">
      <CardContent className="space-y-3 px-4">
        <div className="flex items-center gap-2">
          {icon}
          <h3 className="text-base font-semibold">{title}</h3>
          <span className="ml-auto">{aside}</span>
        </div>
        {children}
      </CardContent>
    </Card>
  );
}

function InfoRow({ label, value, tone, hint }: { label: string; value: ReactNode; tone: string; hint?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2" title={hint}>
      <span className="text-sm">{label}</span>
      <span className={cn("rounded-full px-3 py-0.5 text-sm font-semibold", tone)}>{value}</span>
    </div>
  );
}

function speak(text: string) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    toast.error("Browser ini tidak mendukung suara (Text-to-Speech).");
    return;
  }
  const synth = window.speechSynthesis;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "ja-JP";
  const voice = synth.getVoices().find((v) => v.lang.toLowerCase().startsWith("ja"));
  if (voice) u.voice = voice;
  else toast.message("Suara bahasa Jepang belum terpasang di perangkat ini, hasil pelafalan bisa kurang tepat.");
  synth.cancel();
  synth.speak(u);
}

function Example({ ex }: { ex: KanjiNote["examples"][number] }) {
  return (
    <div className="space-y-1 rounded-md border border-sky-200 bg-sky-50/60 p-3 dark:border-sky-900 dark:bg-sky-950/30">
      {ex.tokens.length ? (
        <FuriganaText tokens={ex.tokens} className="text-lg leading-loose" />
      ) : (
        <p lang="ja" className="text-lg">
          {ex.ja}
        </p>
      )}
      {ex.id && <p className="text-sm">{ex.id}</p>}
    </div>
  );
}

function AskAi({ busy, onRun, again }: { busy: boolean; onRun: () => void; again?: boolean }) {
  return (
    <Button size="sm" variant={again ? "ghost" : "default"} disabled={busy} onClick={onRun} data-testid="kanji-explain">
      {busy ? <Loader2 className="animate-spin" /> : <Sparkles />}
      {again ? "Buat ulang dengan AI" : "Buat penjelasan lengkap dengan AI"}
    </Button>
  );
}

export function KanjiDetailView() {
  const { char } = useParams<{ char: string }>();
  const ch = decodeURIComponent(char ?? "");
  const [k, setK] = useState<KanjiDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setK(await api(`/library/kanji/${encodeURIComponent(ch)}`, kanjiDetailSchema));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat kanji");
    }
  }, [ch]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- memuat detail kanji
    void load();
    const on = () => void load();
    window.addEventListener(COLLECT_SAVED_EVENT, on);
    return () => window.removeEventListener(COLLECT_SAVED_EVENT, on);
  }, [load]);

  async function explain() {
    setBusy(true);
    try {
      setK(await api(`/library/kanji/${encodeURIComponent(ch)}/explain`, kanjiDetailSchema, { method: "POST" }));
      toast.success("Penjelasan lengkap dibuat. Cek ulang bagian yang meragukan.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal membuat penjelasan");
    } finally {
      setBusy(false);
    }
  }

  async function bookmark() {
    if (!k) return;
    const meaning = k.meaning_id || k.note?.meaning_id || k.meaning_en;
    if (!meaning) return;
    try {
      const c = await api("/cards", cardSchema, {
        method: "POST",
        body: {
          kind: "kanji",
          term: k.character,
          reading: [...k.onyomi, ...k.kunyomi_plain].slice(0, 6).join("、"),
          meaning_id: meaning,
          details: { onyomi: k.onyomi, kunyomi: k.kunyomi, words: k.common_words.slice(0, 4).map((w) => `${w.word}(${w.reading})`) },
          from_ai: k.origin !== "user",
        },
      });
      setK({ ...k, card_id: c.id });
      toast.success(`${k.character} disimpan ke kartu hafalan`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menyimpan");
    }
  }

  if (error)
    return (
      <div className="space-y-3">
        <BackLink />
        <p className="text-destructive text-sm">{error}</p>
      </div>
    );
  if (!k) return <Skeleton className="h-96 w-full" />;

  const note = k.note;
  const meaningId = k.meaning_id || note?.meaning_id;
  const kunPlain = k.kunyomi_plain.length ? k.kunyomi_plain : k.kunyomi;
  const firstTip = note?.tips[0];
  const otherWords = [
    ...k.common_words.map((w) => ({ word: w.word, reading: w.reading, meaning: w.meaning_en, src: "JMdict" })),
    ...k.vocabulary
      .filter((v) => !k.common_words.some((w) => w.word === v.word))
      .map((v) => ({ word: v.word, reading: v.reading, meaning: v.meaning_id, src: "soal kamu" })),
  ];

  return (
    <div className="space-y-5" data-testid="kanji-detail">
      <BackLink />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 lang="ja" className="text-2xl font-bold tracking-tight text-[#C62835] dark:text-[#F08A98]">漢字ライブラリ</h1>
          <p className="text-muted-foreground text-sm">Pelajari kanji dengan lengkap: cara baca, arti, dan penggunaannya</p>
        </div>
        {k.card_id ? (
          <Button variant="outline" asChild>
            <Link href="/cards">
              <BookmarkCheck className="text-primary" /> Tersimpan di kartu
            </Link>
          </Button>
        ) : (
          <Button variant="outline" onClick={() => void bookmark()} disabled={!(meaningId || k.meaning_en)}>
            <BookmarkPlus /> Simpan ke Bookmark
          </Button>
        )}
      </div>

      <Card className="py-4">
        <CardContent className="grid gap-5 px-4 lg:grid-cols-[13rem_1fr_17rem]">
          <div className="flex flex-col items-center gap-2">
            <div className="flex aspect-square w-full items-center justify-center rounded-xl bg-rose-50 dark:bg-rose-950/30">
              <span lang="ja" className="text-[8rem] leading-none font-bold" data-testid="kanji-big">
                {k.character}
              </span>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => speak([k.character, ...k.onyomi, ...kunPlain].join("。"))}
              title="Dibacakan oleh suara bawaan browser (Text-to-Speech), bukan rekaman penutur asli"
            >
              <Volume2 /> Play Pronunciation
            </Button>
          </div>

          <div className="min-w-0 space-y-4">
            <div className="flex flex-wrap gap-2">
              {k.jlpt && (
                <Badge className="bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200" title="Perkiraan dari daftar Jonathan Waller">
                  JLPT N{k.jlpt}
                </Badge>
              )}
              {k.frequency && k.frequency <= 1000 && (
                <Badge className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">Umum</Badge>
              )}
              {k.grade && (
                <Badge className="bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200">
                  {k.grade <= 6 ? `Kelas ${k.grade} SD` : (GRADE_LABEL[k.grade] ?? "Kanji")}
                </Badge>
              )}
              <OriginTag origin={k.origin ?? (note ? "ai_generated" : null)} />
            </div>
            <p lang="ja" className="text-5xl font-bold">
              {k.character}
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1">
                <span className="inline-block rounded-full border border-rose-200 bg-rose-50 px-3 py-0.5 text-sm font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                  Onyomi (音読み)
                </span>
                <p lang="ja" className="text-lg">
                  {k.onyomi.join("・") || "-"}
                </p>
              </div>
              <div className="space-y-1">
                <span className="inline-block rounded-full border border-sky-200 bg-sky-50 px-3 py-0.5 text-sm font-medium text-sky-700 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-300">
                  Kunyomi (訓読み)
                </span>
                <p lang="ja" className="text-lg">
                  {k.kunyomi.length
                    ? k.kunyomi.map((r, i) => {
                        const [stem, oku] = r.split(".");
                        return (
                          <span key={r}>
                            {i > 0 && "、"}
                            {stem}
                            {oku && <span className="text-muted-foreground">・{oku}</span>}
                          </span>
                        );
                      })
                    : "-"}
                </p>
              </div>
            </div>
            <div className="grid gap-4 border-t pt-4 sm:grid-cols-2 sm:divide-x">
              <div className="space-y-1 sm:pr-4">
                <p className="text-sm font-semibold">Arti (Indonesia)</p>
                {meaningId ? (
                  <p>{meaningId}</p>
                ) : (
                  <p className="text-muted-foreground text-sm">Belum ada. Buat penjelasan AI di bawah untuk mengisinya.</p>
                )}
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold">Meaning (English)</p>
                <p>{k.meanings_en.join(", ") || k.meaning_en || "-"}</p>
              </div>
            </div>
          </div>

          <div className="bg-muted/40 rounded-xl border p-4" data-testid="kanji-info">
            <div className="mb-2 flex items-center gap-2">
              <Lightbulb className="size-5 text-amber-500" />
              <h2 className="font-semibold">Info Penting</h2>
            </div>
            <div className="divide-y">
              {k.jlpt != null && (
                <InfoRow
                  label="Tingkat JLPT"
                  value={`N${k.jlpt}`}
                  tone="bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200"
                  hint="Perkiraan. JLPT tidak merilis daftar kanji resmi sejak 2010."
                />
              )}
              {k.strokes != null && (
                <InfoRow label="Jumlah Goresan" value={k.strokes} tone="bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200" />
              )}
              {k.radical?.character && (
                <InfoRow
                  label="Radikal"
                  value={
                    <span lang="ja">
                      {k.radical.character} <span className="text-xs font-normal">({k.radical.name_en}, no. {k.radical.number})</span>
                    </span>
                  }
                  tone="bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                />
              )}
              {k.frequency != null && (
                <InfoRow
                  label="Frekuensi"
                  value={`#${k.frequency.toLocaleString("id-ID")}`}
                  tone="bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200"
                  hint="Peringkat pemakaian di koran Jepang (1 = paling sering, dari 2.500 kanji)"
                />
              )}
              <InfoRow label="Muncul di soal kamu" value={k.question_count} tone="bg-muted" />
            </div>
            {k.frequency != null && (
              <p className="text-muted-foreground mt-2 text-[11px]">Frekuensi: peringkat di koran, 1 = paling sering dari 2.500.</p>
            )}
          </div>
        </CardContent>
      </Card>

      {k.collection && <CollectionPanel key={`${k.collection.card.id}-${k.collection.contexts.length}`} collection={k.collection} />}

      <CollectZone source={{ module: "library", label: `Kanji Library ${k.character}` }}>
      <Tabs defaultValue="detail">
        <TabsList className="h-auto w-full justify-start gap-1 bg-transparent p-0">
          {[
            ["detail", "Detail", <BookOpen key="i" />],
            ["examples", "Contoh Kalimat", <MessageSquareText key="i" />],
            ["synonyms", "Sinonim & Antonim", <ArrowLeftRight key="i" />],
            ["related", "Related Kanji", <Link2 key="i" />],
            ["tips", "Tips Belajar", <Star key="i" />],
          ].map(([v, label, icon]) => (
            <TabsTrigger
              key={v as string}
              value={v as string}
              className="data-[state=active]:border-b-primary data-[state=active]:text-primary rounded-none border-b-2 px-4 py-2 data-[state=active]:shadow-none"
            >
              {icon}
              {label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="detail">
          <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
            <Section
              icon={<BookOpen className="text-primary size-5" />}
              title="Penjelasan Lengkap"
              aside={note ? <AiNote /> : null}
            >
              {note?.explanation_id ? (
                <p className="leading-relaxed">{note.explanation_id}</p>
              ) : (
                <div className="space-y-2">
                  <p className="text-muted-foreground text-sm">
                    Penjelasan lengkap, contoh kalimat, sinonim, dan tips dibuat AI sekali per kanji lalu disimpan. Memakai satu
                    permintaan kuota AI.
                  </p>
                  <AskAi busy={busy} onRun={() => void explain()} />
                </div>
              )}
              {note?.examples[0] && (
                <div className="space-y-1">
                  <p className="text-primary text-sm font-semibold">Contoh Kalimat</p>
                  <Example ex={note.examples[0]} />
                </div>
              )}
            </Section>
            <div className="space-y-4">
              <Section icon={<Star className="size-5 fill-amber-400 text-amber-400" />} title="Tips & Trik">
                {firstTip ? (
                  <div className="rounded-md border border-amber-200 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-950/30">
                    <p className="flex items-center gap-1 font-semibold">
                      <Zap className="size-4 text-amber-500" /> {firstTip.title}
                    </p>
                    <p className="text-sm">{firstTip.body}</p>
                  </div>
                ) : (
                  <p className="text-muted-foreground text-sm">Belum ada tips. Buat penjelasan AI untuk mengisinya.</p>
                )}
              </Section>
              <Section icon={<GraduationCap className="text-primary size-5" />} title="Contoh Penggunaan Lain">
                {otherWords.length ? (
                  <ul className="space-y-1.5 text-sm" data-testid="kanji-words">
                    {otherWords.slice(0, 10).map((w) => (
                      <li key={w.word}>
                        <span lang="ja" className="font-medium">
                          {w.word}
                        </span>
                        {w.reading && (
                          <span lang="ja" className="text-muted-foreground">
                            （{w.reading}）
                          </span>
                        )}
                        {w.meaning && <span> : {w.meaning}</span>}
                        <span className="text-muted-foreground ml-1 text-[10px]">{w.src}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted-foreground text-sm">Belum ada contoh kata.</p>
                )}
              </Section>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="examples">
          <Section icon={<MessageSquareText className="text-primary size-5" />} title="Contoh Kalimat" aside={note ? <AiNote /> : null}>
            {note?.examples.length ? (
              <div className="space-y-2">
                {note.examples.map((ex, i) => (
                  <Example key={i} ex={ex} />
                ))}
                <p className="text-muted-foreground text-xs">Kalimat dari AI. Furigana dibuat analisis morfologi lokal (Sudachi), bisa keliru untuk nama atau kata langka.</p>
              </div>
            ) : (
              <AskAi busy={busy} onRun={() => void explain()} />
            )}
          </Section>
        </TabsContent>

        <TabsContent value="synonyms">
          <Section icon={<ArrowLeftRight className="text-primary size-5" />} title="Sinonim & Antonim" aside={note ? <AiNote /> : null}>
            {note ? (
              <div className="grid gap-4 sm:grid-cols-2">
                {(
                  [
                    ["Sinonim", note.synonyms],
                    ["Antonim", note.antonyms],
                  ] as const
                ).map(([label, items]) => (
                  <div key={label} className="space-y-1">
                    <p className="text-sm font-semibold">{label}</p>
                    {items.length ? (
                      <ul className="space-y-1 text-sm">
                        {items.map((w) => (
                          <li key={w.word}>
                            <span lang="ja" className="font-medium">
                              {w.word}
                            </span>
                            {w.reading && <span lang="ja" className="text-muted-foreground">（{w.reading}）</span>} {w.meaning_id}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-muted-foreground text-sm">Tidak ada yang tepat.</p>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <AskAi busy={busy} onRun={() => void explain()} />
            )}
          </Section>
        </TabsContent>

        <TabsContent value="related">
          <div className="grid gap-4 lg:grid-cols-2">
            <Section icon={<Link2 className="text-primary size-5" />} title="Mirip atau sering tertukar" aside={note ? <AiNote /> : null}>
              {note?.related_kanji.length ? (
                <ul className="space-y-2">
                  {note.related_kanji.map((r) => (
                    <li key={r.character} className="flex items-center gap-3">
                      <Link href={`/library/kanji/${encodeURIComponent(r.character)}`} lang="ja" className="hover:border-primary rounded-md border px-3 py-1 text-2xl">
                        {r.character}
                      </Link>
                      <span className="text-sm">{r.reason_id}</span>
                    </li>
                  ))}
                </ul>
              ) : note ? (
                <p className="text-muted-foreground text-sm">Tidak ada.</p>
              ) : (
                <AskAi busy={busy} onRun={() => void explain()} />
              )}
            </Section>
            {k.same_radical.length > 0 && (
              <Section icon={<Link2 className="text-primary size-5" />} title={`Radikal yang sama (${k.radical?.character ?? ""})`}>
                <ul className="flex flex-wrap gap-2">
                  {k.same_radical.map((r) => (
                    <li key={r.character}>
                      <Link
                        href={`/library/kanji/${encodeURIComponent(r.character)}`}
                        title={r.meaning_en}
                        lang="ja"
                        className="hover:border-primary block rounded-md border px-3 py-1 text-2xl"
                      >
                        {r.character}
                      </Link>
                    </li>
                  ))}
                </ul>
                <p className="text-muted-foreground text-xs">Dari KANJIDIC2, diurutkan dari yang paling sering dipakai.</p>
              </Section>
            )}
          </div>
        </TabsContent>

        <TabsContent value="tips">
          <Section icon={<Star className="size-5 fill-amber-400 text-amber-400" />} title="Tips Belajar" aside={note ? <AiNote /> : null}>
            {note?.tips.length ? (
              <div className="space-y-2">
                {note.tips.map((t, i) => (
                  <div key={i} className="rounded-md border border-amber-200 bg-amber-50 p-3 dark:border-amber-900 dark:bg-amber-950/30">
                    <p className="font-semibold">{t.title}</p>
                    <p className="text-sm">{t.body}</p>
                  </div>
                ))}
              </div>
            ) : (
              <AskAi busy={busy} onRun={() => void explain()} />
            )}
          </Section>
        </TabsContent>
      </Tabs>
      </CollectZone>

      {note && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">
            Penjelasan AI ({note.llm_model ?? "AI"}), {new Date(note.updated_at).toLocaleDateString("id-ID")}.
          </span>
          <AskAi busy={busy} onRun={() => void explain()} again />
        </div>
      )}

      <Section icon={<BookOpen className="text-primary size-5" />} title={`Muncul di soal kamu (${k.question_count})`}>
        <QuestionLinks items={k.questions} />
      </Section>

      {k.attribution && <p className="text-muted-foreground text-[11px]">{k.attribution}</p>}
    </div>
  );
}

function BackLink() {
  return (
    <Button variant="ghost" size="sm" asChild>
      <Link href="/library/kanji">
        <ArrowLeft /> Kembali ke Kanji Library
      </Link>
    </Button>
  );
}
