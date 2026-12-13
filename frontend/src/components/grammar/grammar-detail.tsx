"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  FileText,
  Lightbulb,
  Link2,
  Pencil,
  Star,
  Trash2,
  Volume2,
} from "lucide-react";
import { FuriganaText } from "@/components/questions/japanese-text";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/native-select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import {
  emitGrammarChanged,
  FIELD_ORIGIN_LABEL,
  grammarStateSchema,
  LEVEL_SOURCE_LABEL,
  LEVEL_TONE,
  STATUS_LABEL,
  type GrammarDetail,
  type GrammarExample,
  type GrammarStatus,
} from "@/lib/grammar-schemas";
import { speakJa } from "@/lib/speech";
import { cn } from "@/lib/utils";

const REL_LABEL: Record<string, string> = { similar: "Mirip", confusable: "Sering tertukar", contrast: "Kebalikan", variant: "Varian" };

export function LevelBadge({ level, className }: { level: number; className?: string }) {
  return <span className={cn("rounded-md px-2 py-0.5 text-xs font-bold", LEVEL_TONE[level]?.badge, className)}>JLPT N{level}</span>;
}

export function OriginBadge({ origin }: { origin?: string }) {
  if (!origin) return null;
  return (
    <Badge
      variant="outline"
      className={cn(
        "text-[10px] font-normal",
        origin === "ai_generated" && "border-amber-400 text-amber-700",
        origin === "source" && "border-sky-400 text-sky-700",
      )}
    >
      {FIELD_ORIGIN_LABEL[origin] ?? origin}
    </Badge>
  );
}

export function LevelInfo({ g }: { g: Pick<GrammarDetail, "level_source" | "level_confidence" | "level_needs_review"> }) {
  return (
    <span className="text-muted-foreground inline-flex flex-wrap items-center gap-1 text-xs">
      Level: {LEVEL_SOURCE_LABEL[g.level_source]}
      {g.level_confidence != null && g.level_source === "ai" && ` (keyakinan ${Math.round(g.level_confidence * 100)}%)`}
      {g.level_needs_review && (
        <Badge variant="outline" className="border-amber-400 text-amber-700" data-testid="needs-review">
          <AlertTriangle className="size-3" /> Needs Review
        </Badge>
      )}
    </span>
  );
}

function ExampleBox({ ex, n }: { ex: GrammarExample; n: number }) {
  return (
    <div className="space-y-1 rounded-2xl border border-[#f1d6cb] bg-[#fff7f0]/80 p-3 dark:border-white/10 dark:bg-white/5" data-testid="grammar-example">
      <div className="flex items-start gap-2">
        <span className="text-muted-foreground mt-2 text-xs font-semibold">{n}.</span>
        <div className="min-w-0 flex-1">
          {ex.tokens.length ? (
            <FuriganaText tokens={ex.tokens} className="text-lg leading-loose" />
          ) : (
            <p lang="ja" className="text-lg">
              {ex.ja}
            </p>
          )}
          {ex.reading && (
            <p lang="ja" className="text-muted-foreground text-xs" data-testid="example-reading">
              {ex.reading}
            </p>
          )}
        </div>
        <Button size="icon" variant="ghost" className="size-8 shrink-0" onClick={() => speakJa(ex.ja)} aria-label="Dengarkan">
          <Volume2 />
        </Button>
      </div>
      {ex.id && <p className="text-sm">🇮🇩 {ex.id}</p>}
      {ex.en && <p className="text-muted-foreground text-sm">🇬🇧 {ex.en}</p>}
      <div className="flex flex-wrap gap-1">
        <OriginBadge origin={ex.origin} />
        {ex.translation_origin && ex.translation_origin !== ex.origin && (
          <span className="text-muted-foreground text-[10px]">terjemahan: {FIELD_ORIGIN_LABEL[ex.translation_origin]}</span>
        )}
        {ex.personal && <Badge variant="secondary" className="text-[10px]">Contoh pribadi</Badge>}
      </div>
    </div>
  );
}

function Acc({ title, children, open = false }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details open={open} className="group rounded-2xl border">
      <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 font-semibold">
        {title}
        <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-2 px-4 pb-4 text-sm">{children}</div>
    </details>
  );
}

function Field({ label, value, origin, ja }: { label?: string; value: string | null | undefined; origin?: string; ja?: boolean }) {
  if (!value) return null;
  return (
    <div className="space-y-1">
      {(label || origin) && (
        <div className="flex items-center gap-2">
          {label && <span className="text-muted-foreground text-xs font-medium">{label}</span>}
          <OriginBadge origin={origin} />
        </div>
      )}
      <p className="whitespace-pre-wrap" lang={ja ? "ja" : undefined}>
        {value}
      </p>
    </div>
  );
}

export function GrammarDetailPanel({
  g,
  onChanged,
  onOpen,
  onEdit,
  onDeleted,
}: {
  g: GrammarDetail;
  onChanged: (g: GrammarDetail) => void;
  onOpen: (id: string) => void;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const [note, setNote] = useState(g.state.note ?? "");
  const [busy, setBusy] = useState(false);
  const fo = g.field_origin;
  const tips = [g.exam_tips, g.common_mistakes && `Hindari: ${g.common_mistakes}`, g.nuance && `Nuansa: ${g.nuance}`].filter(Boolean) as string[];

  async function setState(body: Record<string, unknown>, msg?: string) {
    setBusy(true);
    try {
      const st = await api(`/grammar/${g.id}/state`, grammarStateSchema, { method: "PUT", body });
      onChanged({ ...g, state: st });
      emitGrammarChanged();
      if (msg) toast.success(msg);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menyimpan");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(`Hapus ${g.pattern} dari library kamu?`)) return;
    try {
      await api(`/grammar/${g.id}`, null, { method: "DELETE" });
      toast.success("Pola dihapus");
      emitGrammarChanged();
      onDeleted();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menghapus");
    }
  }

  return (
    <div className="grid gap-3 xl:grid-cols-[1fr_250px]" data-testid="grammar-detail">
      <div className="min-w-0 space-y-4">
        <Card className="py-4">
          <CardContent className="space-y-4 px-4">
            <div className="flex flex-wrap items-center gap-2">
              <LevelBadge level={g.jlpt_level} />
              {g.category && <Badge variant="outline">{g.category}</Badge>}
              {g.owned ? <Badge variant="secondary">Milikku</Badge> : <Badge variant="outline">Contoh aplikasi</Badge>}
              <div className="ml-auto flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant={g.state.favorite ? "default" : "outline"}
                  disabled={busy}
                  onClick={() => void setState({ favorite: !g.state.favorite }, g.state.favorite ? "Dihapus dari favorit" : "Disimpan ke favorit")}
                  data-testid="grammar-favorite"
                >
                  <Star className={cn(g.state.favorite && "fill-current")} />
                  {g.state.favorite ? "Favorit" : "Simpan ke Favorit"}
                </Button>
                <NativeSelect
                  value={g.state.status}
                  onChange={(e) => void setState({ status: e.target.value as GrammarStatus, studied: true }, "Status belajar diperbarui")}
                  aria-label="Status belajar"
                  className="h-8 w-44"
                  data-testid="grammar-status"
                >
                  {(Object.keys(STATUS_LABEL) as GrammarStatus[]).map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABEL[s]}
                    </option>
                  ))}
                </NativeSelect>
                {g.editable && (
                  <>
                    <Button size="sm" variant="outline" onClick={onEdit} data-testid="grammar-edit">
                      <Pencil /> Edit
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => void remove()} aria-label="Hapus">
                      <Trash2 />
                    </Button>
                  </>
                )}
              </div>
            </div>
            <div className="flex items-end gap-3">
              <div>
                <h2 lang="ja" className="text-4xl font-extrabold tracking-wide sm:text-[40px]" data-testid="detail-pattern">
                  {g.pattern}
                </h2>
                <p className="text-muted-foreground mt-1" lang="ja">
                  {g.reading}
                  {g.romaji && <span className="ml-2 italic">{g.romaji}</span>}
                </p>
              </div>
              <Button size="icon" variant="ghost" onClick={() => speakJa(g.reading || g.pattern)} aria-label="Dengarkan pola">
                <Volume2 />
              </Button>
            </div>
            <LevelInfo g={g} />
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl bg-[#fdeceb] p-3 dark:bg-rose-950/30">
                <div className="flex items-center gap-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
                  Arti (Indonesia) <OriginBadge origin={fo.meaning_id} />
                </div>
                <p className="mt-1 font-medium" data-testid="meaning-id">
                  {g.meaning_id || "—"}
                </p>
              </div>
              <div className="rounded-2xl bg-[#fff7f0] p-3 dark:bg-indigo-950/30">
                <div className="flex items-center gap-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                  Meaning (English) <OriginBadge origin={fo.meaning_en} />
                </div>
                <p className="mt-1 font-medium" data-testid="meaning-en">
                  {g.meaning_en || "—"}
                </p>
              </div>
            </div>
            <Tabs defaultValue="explain" className="pt-1">
              <TabsList className="w-full justify-start overflow-x-auto">
                <TabsTrigger value="explain">Penjelasan Lengkap</TabsTrigger>
                <TabsTrigger value="examples">Contoh Kalimat ({g.examples.length})</TabsTrigger>
                <TabsTrigger value="related">Related Grammar</TabsTrigger>
                <TabsTrigger value="tips">Tips & Trik</TabsTrigger>
              </TabsList>
              <TabsContent value="explain" className="space-y-3">
                <Acc title="1. Makna dan Penggunaan" open>
                  <Field value={g.explanation_id} origin={fo.explanation_id} />
                  <Field label="English" value={g.explanation_en} origin={fo.explanation_en} />
                  <Field label="Kondisi pemakaian" value={g.usage_notes} origin={fo.usage_notes} />
                  {g.examples[0] && (
                    <div className="space-y-1">
                      <span className="text-muted-foreground text-xs font-medium">Contoh Kalimat</span>
                      <ExampleBox ex={g.examples[0]} n={1} />
                    </div>
                  )}
                  {!g.explanation_id && !g.usage_notes && !g.examples.length && <p className="text-muted-foreground">Belum ada penjelasan.</p>}
                </Acc>
                <Acc title="2. Pola Bentuk">
                  <Field label="Rumus" value={g.formation} origin={fo.formation} ja />
                  <Field label="Jenis kata yang disambung" value={g.connections} origin={fo.connections} />
                </Acc>
                <Acc title="3. Tingkat Formalitas">
                  <Field value={g.formality} origin={fo.formality} />
                  <Field label="Nuansa" value={g.nuance} origin={fo.nuance} />
                </Acc>
                <Acc title="4. Perbedaan dengan Pola Lain">
                  {g.similar.length ? (
                    <ul className="space-y-2">
                      {g.similar.map((s, i) => (
                        <li key={i}>
                          <span lang="ja" className="font-medium">
                            {s.pattern}
                          </span>
                          : {s.difference_id}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground">Belum ada perbandingan.</p>
                  )}
                  <OriginBadge origin={fo.similar} />
                </Acc>
              </TabsContent>
              <TabsContent value="examples" className="space-y-2">
                {g.examples.length ? g.examples.map((ex, i) => <ExampleBox key={i} ex={ex} n={i + 1} />) : <p className="text-muted-foreground text-sm">Belum ada contoh.</p>}
                <p className="text-muted-foreground text-xs">Furigana dan bacaan hiragana dibuat dari analisis morfologi (SudachiPy), bisa keliru untuk kanji dengan banyak bacaan.</p>
              </TabsContent>
              <TabsContent value="related" className="space-y-2">
                {g.related.length ? (
                  g.related.map((r, i) => (
                    <div key={i} className="flex items-start gap-2 rounded-2xl border p-3 text-sm">
                      <Badge variant="outline">{REL_LABEL[r.relation_type] ?? r.relation_type}</Badge>
                      <div className="min-w-0 flex-1">
                        {r.id ? (
                          <button type="button" className="font-medium underline" lang="ja" onClick={() => onOpen(r.id!)}>
                            {r.pattern}
                          </button>
                        ) : (
                          <span lang="ja" className="font-medium">
                            {r.pattern}
                          </span>
                        )}
                        {r.jlpt_level && <span className="text-muted-foreground ml-2 text-xs">N{r.jlpt_level}</span>}
                        {!r.id && <span className="text-muted-foreground ml-2 text-xs">(belum ada di library)</span>}
                        <p className="text-muted-foreground">{r.note_id ?? r.meaning_id}</p>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-muted-foreground text-sm">Belum ada pola terkait.</p>
                )}
              </TabsContent>
              <TabsContent value="tips" className="space-y-2">
                {tips.length ? (
                  tips.map((t, i) => (
                    <p key={i} className="flex gap-2 text-sm">
                      <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" /> {t}
                    </p>
                  ))
                ) : (
                  <p className="text-muted-foreground text-sm">Belum ada tips.</p>
                )}
                <OriginBadge origin={fo.exam_tips} />
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>


        <Card className="py-4">
          <CardContent className="space-y-3 px-4 text-sm">
            <h3 className="flex items-center gap-2 font-semibold">
              <FileText className="size-4" /> Sumber
            </h3>
            {g.sources.length ? (
              <ul className="space-y-2" data-testid="grammar-sources">
                {g.sources.map((s, i) => (
                  <li key={i} className="rounded-md border p-2">
                    <span className="font-medium">{s.filename}</span>
                    {s.page && <span className="text-muted-foreground"> · hal. {s.page}</span>}
                    {s.section && <span className="text-muted-foreground"> · {s.section}</span>}
                    {s.personal && <Badge variant="secondary" className="ml-2 text-[10px]">Pribadi</Badge>}
                    {s.excerpt && (
                      <p lang="ja" className="text-muted-foreground mt-1 line-clamp-3 text-xs whitespace-pre-wrap">
                        {s.excerpt}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">
                {g.owned ? "Ditambahkan manual, tanpa dokumen sumber." : "Contoh bawaan aplikasi (ditulis orisinal, belum diverifikasi ahli)."}
              </p>
            )}
            <h3 className="flex items-center gap-2 pt-2 font-semibold">
              <BookOpen className="size-4" /> Catatan pribadi
            </h3>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Tulis catatanmu tentang pola ini" rows={3} data-testid="grammar-note" />
            <Button size="sm" variant="outline" disabled={busy || note === (g.state.note ?? "")} onClick={() => void setState({ note }, "Catatan disimpan")}>
              Simpan catatan
            </Button>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-4">
        <Card className="py-4">
          <CardContent className="space-y-2 px-4">
            <h3 className="flex items-center gap-2 font-semibold">
              <Lightbulb className="size-4 text-amber-500" /> Tips Belajar
            </h3>
            {[
              g.formation && `Hafalkan rumusnya: ${g.formation}`,
              g.examples.length > 0 && "Baca contoh kalimat dengan suara lalu tutup terjemahannya.",
              g.similar[0] && `Bandingkan dengan ${g.similar[0].pattern}.`,
              "Tandai status Dikuasai bila sudah bisa membuat kalimat sendiri.",
            ]
              .filter(Boolean)
              .map((t, i) => (
                <p key={i} className="flex gap-2 text-sm">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" /> <span lang="ja">{t as string}</span>
                </p>
              ))}
          </CardContent>
        </Card>
        <Card className="py-4">
          <CardContent className="space-y-2 px-4">
            <h3 className="flex items-center gap-2 font-semibold">
              <Link2 className="size-4" /> Terkait dengan
            </h3>
            {g.related.filter((r) => r.id).length ? (
              g.related
                .filter((r) => r.id)
                .map((r) => (
                  <button key={r.id} type="button" onClick={() => onOpen(r.id!)} className="hover:bg-muted/50 block w-full rounded-md border p-2 text-left">
                    <span lang="ja" className="font-medium">
                      {r.pattern}
                    </span>
                    <span className="text-muted-foreground block text-xs">{r.romaji ?? r.reading}</span>
                  </button>
                ))
            ) : (
              <p className="text-muted-foreground text-sm">Belum ada.</p>
            )}
          </CardContent>
        </Card>
        {g.question_count > 0 && (
          <Button asChild size="sm" className="w-full">
            <Link href={`/questions?grammar_id=${g.id}`}>Lihat {g.question_count} soal latihan</Link>
          </Button>
        )}
      </div>
    </div>
  );
}
