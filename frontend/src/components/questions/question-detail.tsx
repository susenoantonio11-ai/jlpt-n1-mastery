"use client";

import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  AlertCircle,
  ArrowLeft,
  BadgeCheck,
  Bookmark,
  BookmarkCheck,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  History,
  NotebookPen,
  Pencil,
  Trash2,
  XCircle,
} from "lucide-react";
import { useAuth } from "@/components/auth/auth-provider";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { enrichOutSchema } from "@/lib/ai-schemas";
import { qbQuestionRecordSchema } from "@/lib/question-bank-schemas";
import { MODE_LABEL } from "@/lib/labels";
import {
  historySchema,
  noteSchema,
  questionDetailSchema,
  type QuestionDetail,
  type QuestionHistory,
} from "@/lib/question-schemas";
import { AnswerOriginBadge, CategoryBadge, DifficultyDots, OriginTag, VerificationBadge } from "./badges";
import { CollectZone } from "@/components/collect/collect-provider";
import { FuriganaText, StemText, tokenArrayFrom, tokensFrom } from "./japanese-text";
import { EnrichmentPanel } from "./enrichment-panel";
import { AudioPlayer, MediaImage } from "@/components/media/audio-player";
import { LiveTranscript } from "@/components/media/live-transcript";
import { useI18n } from "@/lib/i18n/auth-i18n";
import { adminQuestionPath, isAdminQuestionContext, QUESTION_BANK_HOME, questionBankRecordPath } from "@/lib/question-links";

const dt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" });

export function QuestionDetailView() {
  const { t: tx } = useI18n();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const pathname = usePathname();
  // Kelola (edit, hapus, duplikat, verifikasi) hanya di Question Bank Resources Studio; tampilan learner baca-saja
  const manage = isAdminQuestionContext(pathname);
  const { user } = useAuth();
  const [q, setQ] = useState<QuestionDetail | null>(null);
  const [recordId, setRecordId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [showFurigana, setShowFurigana] = useState(user?.settings?.show_furigana ?? true);
  const [showAnswer, setShowAnswer] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setQ(await api(`/questions/${id}`, questionDetailSchema));
    } catch (e) {
      setError(e instanceof Error ? e.message : "");
    }
  }, [id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch awal
    void load();
  }, [load]);

  useEffect(() => {
    if (!manage) return;
    api(`/question-bank/questions/${id}/record`, qbQuestionRecordSchema)
      .then((r) => setRecordId(r.record_id))
      .catch(() => setRecordId(null));
  }, [manage, id]);
  const backHref = manage ? (recordId ? questionBankRecordPath(recordId) : QUESTION_BANK_HOME) : "/practice";

  // Furigana dibuat otomatis (analisis morfologi di server, tanpa AI) saat pertama kali dibutuhkan
  const needsFurigana = !!q && showFurigana && !q.explanations.some((e) => e.kind === "furigana" && e.language === "ja");
  const furiganaRequested = useRef(false);
  useEffect(() => {
    if (!needsFurigana || furiganaRequested.current) return;
    furiganaRequested.current = true;
    api(`/questions/${id}/furigana`, enrichOutSchema, { method: "POST" })
      .then((r) => setQ(r.question))
      .catch(() => undefined);
  }, [needsFurigana, id]);

  if (error !== null)
    return (
      <Alert variant="destructive" className="max-w-xl">
        <AlertCircle />
        <AlertTitle>{tx("qd.soal_tidak_bisa_dibuka")}</AlertTitle>
        <AlertDescription>
          {error || tx("qd.gagal_memuat_soal")}
          <Button size="sm" variant="outline" className="mt-2" asChild>
            <Link href={manage ? QUESTION_BANK_HOME : "/practice"}>
              {manage ? tx("qd.kembali_ke_question_bank") : tx("qd.kembali_ke_learning_center")}
            </Link>
          </Button>
        </AlertDescription>
      </Alert>
    );
  if (!q) return <Skeleton className="h-96 w-full" />;

  // Furigana analisis morfologi (bahasa "ja") diutamakan, bacaan manual user sebagai cadangan
  const furigana =
    q.explanations.find((e) => e.kind === "furigana" && e.language === "ja") ??
    q.explanations.find((e) => e.kind === "furigana");
  const stemTokens = tokensFrom(furigana?.content);
  const promptTokens = tokenArrayFrom(furigana?.content.prompt);
  const passageTokens = tokenArrayFrom(furigana?.content.passage);
  const optionTokens = Array.isArray(furigana?.content.options) ? (furigana.content.options as unknown[]).map(tokenArrayFrom) : [];

  async function toggleBookmark() {
    const on = !q!.is_bookmarked;
    setQ({ ...q!, is_bookmarked: on });
    try {
      await api(`/questions/${q!.id}/bookmark`, null, { method: on ? "PUT" : "DELETE" });
      toast.success(on ? tx("qd.ditambahkan_ke_bookmark") : tx("qd.bookmark_dihapus"));
    } catch (e) {
      setQ({ ...q!, is_bookmarked: !on });
      toast.error(e instanceof Error ? e.message : tx("qd.gagal"));
    }
  }

  async function duplicate() {
    setBusy(true);
    try {
      const d = await api(`/questions/${q!.id}/duplicate`, questionDetailSchema, { method: "POST" });
      toast.success(tx("qd.duplikat_dibuat_code", { code: d.code }));
      router.push(adminQuestionPath(d.id));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("qd.gagal_menduplikat"));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await api(`/questions/${q!.id}`, null, { method: "DELETE" });
      toast.success(tx("qd.soal_code_dihapus", { code: q!.code }));
      router.push(backHref);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("qd.gagal_menghapus"));
      setBusy(false);
    }
  }

  async function verify(status: "verified" | "rejected" | "needs_review") {
    setBusy(true);
    try {
      setQ(await api(`/questions/${q!.id}/verification`, questionDetailSchema, { method: "POST", body: { verification_status: status } }));
      toast.success(tx("qd.status_verifikasi_diperbarui"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("qd.gagal"));
    } finally {
      setBusy(false);
    }
  }

  const imageDesc = q.explanations.find((e) => e.kind === "image_description");

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" asChild>
          <Link href={backHref}>
            <ArrowLeft /> {manage ? tx("qd.question_bank") : tx("qd.learning_center")}
          </Link>
        </Button>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => void toggleBookmark()} aria-pressed={q.is_bookmarked}>
            {q.is_bookmarked ? <BookmarkCheck className="text-primary" /> : <Bookmark />} {q.is_bookmarked ? tx("qd.di_bookmark") : tx("qd.bookmark")}
          </Button>
          {manage && (
            <Button variant="outline" size="sm" onClick={() => void duplicate()} disabled={busy}>
              <Copy /> {tx("qd.duplikat")}
            </Button>
          )}
          {manage && q.is_own && (
            <>
              <Button variant="outline" size="sm" asChild>
                <Link href={adminQuestionPath(q.id, "/edit")}>
                  <Pencil /> {tx("qd.edit")}
                </Link>
              </Button>
              <Button variant="outline" size="sm" onClick={() => setConfirmDelete(true)}>
                <Trash2 /> {tx("qd.hapus")}
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <CollectZone
          className="min-w-0 space-y-4"
          source={{ module: q.category === "reading" ? "reading" : "question_bank", questionId: q.id, label: q.code }}
        >
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-muted-foreground font-mono">{q.code}</span>
                <CategoryBadge category={q.category} />
                <DifficultyDots value={q.difficulty} />
                {!q.is_own && <Badge variant="outline">{tx("qd.contoh_sistem")}</Badge>}
              </div>
              <CardAction>
                <div className="flex items-center gap-2">
                  <Switch id="furi" checked={showFurigana} onCheckedChange={setShowFurigana} />
                  <Label htmlFor="furi" className="text-xs">
                    {tx("qd.furigana")}
                  </Label>
                </div>
              </CardAction>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className={`space-y-4 ${showFurigana ? "" : "furigana-hidden"}`}>
              {q.prompt_ja &&
                (promptTokens ? (
                  <FuriganaText tokens={promptTokens} className="text-muted-foreground text-sm leading-loose" />
                ) : (
                  <p lang="ja" className="text-muted-foreground text-sm">
                    {q.prompt_ja}
                  </p>
                ))}
              {q.audio && <AudioPlayer assetId={q.audio.id} title={q.audio.title} audioRef={audioRef} />}
              {q.image && <MediaImage assetId={q.image.id} alt={q.image.title} />}
              {imageDesc && (
                <div className="rounded-md border p-3 text-sm" data-testid="image-description">
                  <div className="mb-1 flex flex-wrap items-center gap-2">
                    <span className="font-medium">{tx("qd.penjelasan_gambar")}</span>
                    {imageDesc.origin === "ai_generated" ? (
                      <Badge variant="outline" className="border-amber-400 text-amber-700">
                        {tx("qd.dibuat_ai_perlu_dicek")}
                      </Badge>
                    ) : (
                      <Badge variant="secondary">{tx("qd.ditulis_user")}</Badge>
                    )}
                  </div>
                  <p className="whitespace-pre-wrap">{String(imageDesc.content.text ?? "")}</p>
                </div>
              )}
              {q.category === "listening" && !q.audio && (
                <p className="text-sm text-amber-700 dark:text-amber-400">
                  {tx("qd.soal_choukai_ini_belum_punya")}
                </p>
              )}
              {q.audio && (
                <LiveTranscript
                  asset={q.audio}
                  audioRef={audioRef}
                  canTranscribe={q.is_own}
                  onUpdated={(a) =>
                    setQ((cur) =>
                      cur && cur.audio
                        ? {
                            ...cur,
                            audio: {
                              ...cur.audio,
                              transcript_ja: a.transcript_ja,
                              transcript_segments: a.transcript_segments,
                              transcript_vocab: a.transcript_vocab,
                              transcript_origin: a.transcript_origin,
                            },
                          }
                        : cur,
                    )
                  }
                />
              )}
              {q.shared_passage && (
                <p className="text-muted-foreground text-xs" data-testid="shared-passage-badge">
                  {tx("scr.pg.qdetail", { order: q.shared_passage.question_order ?? "?", n: q.shared_passage.question_count })}
                </p>
              )}
              {q.passage_ja && (
                <div lang="ja" data-collect-block className="bg-muted/50 max-h-96 overflow-y-auto rounded-md p-4 text-base leading-loose whitespace-pre-wrap">
                  {passageTokens ? <FuriganaText tokens={passageTokens} inline /> : q.passage_ja}
                </div>
              )}
              <div>
                {stemTokens ? (
                  <FuriganaText tokens={stemTokens} target={q.target_text} className="text-xl leading-[2.4]" />
                ) : (
                  <StemText text={q.stem_ja} target={q.target_text} className="text-xl" />
                )}
                {showFurigana && !stemTokens && q.reading && (
                  <p lang="ja" className="text-muted-foreground mt-1 text-sm">
                    {q.reading}
                  </p>
                )}
                {showFurigana && !stemTokens && !q.reading && (
                  <p className="text-muted-foreground mt-1 text-xs">{tx("qd.menyiapkan_furigana")}</p>
                )}
              </div>

              <ol className="space-y-2">
                {q.options.map((o) => {
                  const mark = showAnswer && o.is_correct;
                  return (
                    <li key={o.id} className={`flex items-center gap-3 rounded-md border px-3 py-2 ${mark ? "border-emerald-500 bg-emerald-500/10" : ""}`}>
                      <span className="text-muted-foreground w-4 text-sm">{o.position}</span>
                      <span lang="ja" className="flex-1 text-base leading-loose">
                        {optionTokens[o.position - 1] ? <FuriganaText tokens={optionTokens[o.position - 1]!} inline /> : o.text_ja}
                      </span>
                      {mark && <CheckCircle2 className="size-4 text-emerald-600" aria-label={tx("qd.jawaban_benar")} />}
                    </li>
                  );
                })}
              </ol>
              </div>
              {furigana?.origin === "analyzer" && showFurigana && (
                <p className="text-muted-foreground text-xs">{tx("qd.furigana_dari_analisis_morfologi_otomati")}</p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => setShowAnswer((s) => !s)}>
                  {showAnswer ? <EyeOff /> : <Eye />} {showAnswer ? tx("qd.sembunyikan_jawaban") : tx("qd.tampilkan_jawaban")}
                </Button>
                <AnswerOriginBadge origin={q.answer_origin} />
              </div>
              {showAnswer && q.answer_origin === "ai_suggested" && (
                <Alert>
                  <AlertCircle />
                  <AlertTitle>{tx("qd.ai_suggested_answer_requires_verificatio")}</AlertTitle>
                  <AlertDescription>{tx("qd.kunci_ini_ditebak_ai_karena")}</AlertDescription>
                </Alert>
              )}
              {showAnswer && !q.options.some((o) => o.is_correct) && (
                <p className="text-sm text-amber-700 dark:text-amber-400">{tx("qd.soal_ini_belum_punya_kunci")}</p>
              )}
            </CardContent>
          </Card>

          <Tabs defaultValue="learn">
            <TabsList>
              <TabsTrigger value="learn">{tx("qd.penjelasan")}</TabsTrigger>
              <TabsTrigger value="notes">
                <NotebookPen /> Catatan ({q.notes.length})
              </TabsTrigger>
              <TabsTrigger value="history">
                <History /> {tx("qd.riwayat")}
              </TabsTrigger>
            </TabsList>
            <TabsContent value="learn" className="space-y-4">
              <TextBlock title={tx("qd.terjemahan_indonesia")} text={q.translation_id} origin={q.explanations.find((e) => e.kind === "translation_id")?.origin} />
              <TextBlock title={tx("qd.penjelasan_jawaban")} text={q.explanation} origin={q.explanations.find((e) => e.kind === "correct_answer")?.origin} />
              <EnrichmentPanel question={q} onChanged={setQ} />
            </TabsContent>
            <TabsContent value="notes">
              <Notes q={q} onChange={(notes) => setQ({ ...q, notes, has_note: notes.length > 0 })} />
            </TabsContent>
            <TabsContent value="history">
              <HistoryView id={q.id} />
            </TabsContent>
          </Tabs>
        </CollectZone>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{tx("qd.status")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <VerificationBadge status={q.verification_status} />
              {manage && q.is_own && (
                <div className="flex flex-wrap gap-2">
                  {q.verification_status !== "verified" && (
                    <Button size="sm" variant="outline" disabled={busy || !q.options.some((o) => o.is_correct)} onClick={() => void verify("verified")}>
                      <BadgeCheck /> {tx("qd.tandai_terverifikasi")}
                    </Button>
                  )}
                  {q.verification_status !== "needs_review" && (
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void verify("needs_review")}>
                      {tx("qd.perlu_ditinjau")}
                    </Button>
                  )}
                  {q.verification_status !== "rejected" && (
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void verify("rejected")}>
                      <XCircle /> {tx("qd.tolak")}
                    </Button>
                  )}
                </div>
              )}
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                <dt className="text-muted-foreground">{tx("qd.sumber")}</dt>
                <dd>
                  {q.source_document ? (
                    manage && recordId ? (
                      <Link className="underline" href={questionBankRecordPath(recordId)}>
                        {q.source_document.filename}
                        {q.source_page ? tx("qd.hal_source_page", { source_page: q.source_page }) : ""}
                      </Link>
                    ) : (
                      <span>
                        {q.source_document.filename}
                        {q.source_page ? tx("qd.hal_source_page", { source_page: q.source_page }) : ""}
                      </span>
                    )
                  ) : q.source_type === "seed" ? (
                    tx("qd.contoh_sistem")
                  ) : (
                    tx("qd.input_manual")
                  )}
                </dd>
                <dt className="text-muted-foreground">{tx("qd.dibuat")}</dt>
                <dd>{dt.format(new Date(q.created_at))}</dd>
                <dt className="text-muted-foreground">{tx("qd.diubah")}</dt>
                <dd>{dt.format(new Date(q.updated_at))}</dd>
                <dt className="text-muted-foreground">{tx("qd.latihan")}</dt>
                <dd>{q.attempts ? tx("qd.attempts_x_benar_correct_x", { attempts: q.attempts, correct: q.correct, pct: Math.round((q.correct * 100) / q.attempts) }) : tx("qd.belum_pernah")}</dd>
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{tx("qd.grammar_dan_tag")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {q.grammar.length === 0 && <p className="text-muted-foreground">{tx("qd.belum_ada_pola_grammar")}</p>}
              {q.grammar.map((g) => (
                <div key={g.id}>
                  <Link href={`/grammar?focus=${g.id}`} lang="ja" className="font-medium hover:underline">
                    {g.pattern}
                  </Link>{" "}
                  <span className="text-muted-foreground">N{g.jlpt_level}</span>
                  <p className="text-muted-foreground">{g.meaning_id}</p>
                </div>
              ))}
              <div className="flex flex-wrap gap-1.5">
                {q.tags.map((t) => (
                  <Badge key={t} variant="outline">
                    #{t}
                  </Badge>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tx("qd.hapus_soal")} {q.code}?</DialogTitle>
            <DialogDescription>{tx("qd.soal_hilang_dari_bank_soal")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">{tx("qd.batal")}</Button>
            </DialogClose>
            <Button variant="destructive" disabled={busy} onClick={() => void remove()}>
              {tx("qd.hapus")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function TextBlock({ title, text, origin }: { title: string; text: string | null; origin?: string }) {
  const { t: tx } = useI18n();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        {origin && (
          <CardAction>
            <OriginTag origin={origin} />
          </CardAction>
        )}
      </CardHeader>
      <CardContent>{text ? <p className="text-sm whitespace-pre-wrap">{text}</p> : <p className="text-muted-foreground text-sm">{tx("qd.belum_diisi")}</p>}</CardContent>
    </Card>
  );
}

function Notes({ q, onChange }: { q: QuestionDetail; onChange: (n: QuestionDetail["notes"]) => void }) {
  const { t: tx } = useI18n();
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function add() {
    if (!draft.trim()) return;
    setBusy(true);
    try {
      const n = await api(`/questions/${q.id}/notes`, noteSchema, { method: "POST", body: { body: draft } });
      onChange([n, ...q.notes]);
      setDraft("");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("qd.gagal_menyimpan_catatan"));
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!editing || !editing.body.trim()) return;
    try {
      const n = await api(`/notes/${editing.id}`, noteSchema, { method: "PATCH", body: { body: editing.body } });
      onChange(q.notes.map((x) => (x.id === n.id ? n : x)));
      setEditing(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("qd.gagal"));
    }
  }
  async function del(id: string) {
    try {
      await api(`/notes/${id}`, null, { method: "DELETE" });
      onChange(q.notes.filter((x) => x.id !== id));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("qd.gagal"));
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{tx("qd.catatan_pribadi")}</CardTitle>
        <CardDescription>{tx("qd.hanya_kamu_yang_bisa_melihat")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} maxLength={5000} placeholder={tx("qd.mis_pola_ini_sering_tertukar")} />
        <Button size="sm" onClick={() => void add()} disabled={busy || !draft.trim()}>
          {tx("qd.simpan_catatan")}
        </Button>
        <ul className="space-y-2">
          {q.notes.map((n) => (
            <li key={n.id} className="rounded-md border p-3 text-sm">
              {editing?.id === n.id ? (
                <div className="space-y-2">
                  <Textarea value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} rows={3} />
                  <div className="flex gap-2">
                    <Button size="xs" onClick={() => void save()}>
                      {tx("qd.simpan")}
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => setEditing(null)}>
                      {tx("qd.batal")}
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="whitespace-pre-wrap">{n.body}</p>
                  <div className="text-muted-foreground mt-1 flex items-center gap-2 text-xs">
                    {dt.format(new Date(n.updated_at))}
                    <Button size="xs" variant="ghost" onClick={() => setEditing({ id: n.id, body: n.body })}>
                      {tx("qd.edit")}
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => void del(n.id)}>
                      {tx("qd.hapus")}
                    </Button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function HistoryView({ id }: { id: string }) {
  const { t: tx } = useI18n();
  const [h, setH] = useState<QuestionHistory | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api(`/questions/${id}/history`, historySchema)
      .then(setH)
      .catch((e) => setErr(e instanceof Error ? e.message : ""));
  }, [id]);
  if (err !== null) return <p className="text-destructive text-sm">{err || tx("qd.gagal")}</p>;
  if (!h) return <Skeleton className="h-40" />;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Section title={tx("qd.riwayat_jawabanmu")}>
        {h.attempts.length === 0 ? (
          <p className="text-muted-foreground text-sm">{tx("qd.belum_pernah_dijawab")}</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {h.attempts.map((a, i) => (
              <li key={i} className="flex items-center gap-2">
                {a.is_correct ? <CheckCircle2 className="size-4 text-emerald-600" /> : <XCircle className="text-destructive size-4" />}
                <span>{dt.format(new Date(a.answered_at))}</span>
                <span className="text-muted-foreground">
                  pilih {a.selected_position ?? "-"} · {MODE_LABEL[a.mode] ?? a.mode}
                  {a.time_spent_ms ? tx("qd.time_spent_ms_1000_dtk", { sec: Math.round(a.time_spent_ms / 1000) }) : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title={tx("qd.riwayat_revisi")}>
        {h.revisions.length === 0 ? (
          <p className="text-muted-foreground text-sm">{tx("qd.tidak_ada_revisi_soal_contoh")}</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {h.revisions.map((r) => (
              <li key={r.revision_no}>
                <span className="font-medium">{tx("qd.revisi")} {r.revision_no}</span> <span className="text-muted-foreground">{dt.format(new Date(r.created_at))}</span>
                {r.change_note && <p className="text-muted-foreground">{r.change_note}</p>}
                <details className="mt-1">
                  <summary className="text-muted-foreground cursor-pointer text-xs">{tx("qd.lihat_isi_saat_itu")}</summary>
                  <p lang="ja" className="mt-1 text-sm">
                    {String(r.snapshot.stem_ja ?? "")}
                  </p>
                  <ol className="text-muted-foreground list-decimal pl-5 text-xs" lang="ja">
                    {Array.isArray(r.snapshot.options) &&
                      (r.snapshot.options as { text_ja: string; is_correct: boolean }[]).map((o, i) => (
                        <li key={i}>
                          {o.text_ja} {o.is_correct ? "✓" : ""}
                        </li>
                      ))}
                  </ol>
                </details>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}
