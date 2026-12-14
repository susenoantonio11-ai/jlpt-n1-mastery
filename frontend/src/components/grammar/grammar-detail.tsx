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
import { localizedMap } from "@/lib/i18n/runtime";
import { useI18n } from "@/lib/i18n/auth-i18n";

const REL_LABEL: Record<string, string> = localizedMap("enum.rel", ["similar", "confusable", "contrast", "variant"]);

export function LevelBadge({ level, className }: { level: number; className?: string }) {
  const { t: tx } = useI18n();
  return <span className={cn("rounded-md px-2 py-0.5 text-xs font-bold", LEVEL_TONE[level]?.badge, className)}>{tx("gr.jlpt_n")}{level}</span>;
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
  const { t: tx } = useI18n();
  return (
    <span className="text-muted-foreground inline-flex flex-wrap items-center gap-1 text-xs">
      {tx("gr.level")} {LEVEL_SOURCE_LABEL[g.level_source]}
      {g.level_confidence != null && g.level_source === "ai" && tx("gr.keyakinan_pct", { pct: Math.round(g.level_confidence * 100) })}
      {g.level_needs_review && (
        <Badge variant="outline" className="border-amber-400 text-amber-700" data-testid="needs-review">
          <AlertTriangle className="size-3" /> {tx("gr.needs_review")}
        </Badge>
      )}
    </span>
  );
}

function ExampleBox({ ex, n }: { ex: GrammarExample; n: number }) {
  const { t: tx } = useI18n();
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
        <Button size="icon" variant="ghost" className="size-8 shrink-0" onClick={() => speakJa(ex.ja)} aria-label={tx("gr.dengarkan")}>
          <Volume2 />
        </Button>
      </div>
      {ex.id && <p className="text-sm">🇮🇩 {ex.id}</p>}
      {ex.en && <p className="text-muted-foreground text-sm">🇬🇧 {ex.en}</p>}
      <div className="flex flex-wrap gap-1">
        <OriginBadge origin={ex.origin} />
        {ex.translation_origin && ex.translation_origin !== ex.origin && (
          <span className="text-muted-foreground text-[10px]">{tx("gr.translationOrigin")} {FIELD_ORIGIN_LABEL[ex.translation_origin]}</span>
        )}
        {ex.personal && <Badge variant="secondary" className="text-[10px]">{tx("gr.contoh_pribadi")}</Badge>}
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
  const { t: tx } = useI18n();
  const [note, setNote] = useState(g.state.note ?? "");
  const [busy, setBusy] = useState(false);
  const fo = g.field_origin;
  const tips = [g.exam_tips, g.common_mistakes && tx("gr.hindari_common_mistakes", { common_mistakes: g.common_mistakes }), g.nuance && tx("gr.nuansa_nuance", { nuance: g.nuance })].filter(Boolean) as string[];

  async function setState(body: Record<string, unknown>, msg?: string) {
    setBusy(true);
    try {
      const st = await api(`/grammar/${g.id}/state`, grammarStateSchema, { method: "PUT", body });
      onChanged({ ...g, state: st });
      emitGrammarChanged();
      if (msg) toast.success(msg);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("gr.gagal_menyimpan"));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(tx("gr.hapus_pattern_dari_library_kamu", { pattern: g.pattern }))) return;
    try {
      await api(`/grammar/${g.id}`, null, { method: "DELETE" });
      toast.success(tx("gr.pola_dihapus"));
      emitGrammarChanged();
      onDeleted();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("gr.gagal_menghapus"));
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
              {g.owned ? <Badge variant="secondary">{tx("gr.milikku")}</Badge> : <Badge variant="outline">{tx("gr.contoh_aplikasi")}</Badge>}
              <div className="ml-auto flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant={g.state.favorite ? "default" : "outline"}
                  disabled={busy}
                  onClick={() => void setState({ favorite: !g.state.favorite }, g.state.favorite ? tx("gr.dihapus_dari_favorit") : tx("gr.disimpan_ke_favorit"))}
                  data-testid="grammar-favorite"
                >
                  <Star className={cn(g.state.favorite && "fill-current")} />
                  {g.state.favorite ? tx("gr.favorit") : tx("gr.simpan_ke_favorit")}
                </Button>
                <NativeSelect
                  value={g.state.status}
                  onChange={(e) => void setState({ status: e.target.value as GrammarStatus, studied: true }, tx("gr.status_belajar_diperbarui"))}
                  aria-label={tx("gr.status_belajar")}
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
                      <Pencil /> {tx("gr.edit")}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => void remove()} aria-label={tx("gr.hapus")}>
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
              <Button size="icon" variant="ghost" onClick={() => speakJa(g.reading || g.pattern)} aria-label={tx("gr.dengarkan_pola")}>
                <Volume2 />
              </Button>
            </div>
            <LevelInfo g={g} />
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl bg-[#fdeceb] p-3 dark:bg-rose-950/30">
                <div className="flex items-center gap-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
                  {tx("gr.arti_indonesia")} <OriginBadge origin={fo.meaning_id} />
                </div>
                <p className="mt-1 font-medium" data-testid="meaning-id">
                  {g.meaning_id || "—"}
                </p>
              </div>
              <div className="rounded-2xl bg-[#fff7f0] p-3 dark:bg-indigo-950/30">
                <div className="flex items-center gap-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                  {tx("gr.meaning_english")} <OriginBadge origin={fo.meaning_en} />
                </div>
                <p className="mt-1 font-medium" data-testid="meaning-en">
                  {g.meaning_en || "—"}
                </p>
              </div>
            </div>
            <Tabs defaultValue="explain" className="pt-1">
              <TabsList className="w-full justify-start overflow-x-auto">
                <TabsTrigger value="explain">{tx("gr.penjelasan_lengkap")}</TabsTrigger>
                <TabsTrigger value="examples">{tx("gr.contoh_kalimat")}{g.examples.length})</TabsTrigger>
                <TabsTrigger value="related">{tx("gr.related_grammar")}</TabsTrigger>
                <TabsTrigger value="tips">{tx("gr.tips_trik")}</TabsTrigger>
              </TabsList>
              <TabsContent value="explain" className="space-y-3">
                <Acc title={tx("gr.1_makna_dan_penggunaan")} open>
                  <Field value={g.explanation_id} origin={fo.explanation_id} />
                  <Field label={tx("gr.english")} value={g.explanation_en} origin={fo.explanation_en} />
                  <Field label={tx("gr.kondisi_pemakaian")} value={g.usage_notes} origin={fo.usage_notes} />
                  {g.examples[0] && (
                    <div className="space-y-1">
                      <span className="text-muted-foreground text-xs font-medium">{tx("gr.contoh_kalimat2")}</span>
                      <ExampleBox ex={g.examples[0]} n={1} />
                    </div>
                  )}
                  {!g.explanation_id && !g.usage_notes && !g.examples.length && <p className="text-muted-foreground">{tx("gr.belum_ada_penjelasan")}</p>}
                </Acc>
                <Acc title={tx("gr.2_pola_bentuk")}>
                  <Field label={tx("gr.rumus")} value={g.formation} origin={fo.formation} ja />
                  <Field label={tx("gr.jenis_kata_yang_disambung")} value={g.connections} origin={fo.connections} />
                </Acc>
                <Acc title={tx("gr.3_tingkat_formalitas")}>
                  <Field value={g.formality} origin={fo.formality} />
                  <Field label={tx("gr.nuansa")} value={g.nuance} origin={fo.nuance} />
                </Acc>
                <Acc title={tx("gr.4_perbedaan_dengan_pola_lain")}>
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
                    <p className="text-muted-foreground">{tx("gr.belum_ada_perbandingan")}</p>
                  )}
                  <OriginBadge origin={fo.similar} />
                </Acc>
              </TabsContent>
              <TabsContent value="examples" className="space-y-2">
                {g.examples.length ? g.examples.map((ex, i) => <ExampleBox key={i} ex={ex} n={i + 1} />) : <p className="text-muted-foreground text-sm">{tx("gr.belum_ada_contoh")}</p>}
                <p className="text-muted-foreground text-xs">{tx("gr.furigana_dan_bacaan_hiragana_dibuat")}</p>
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
                        {!r.id && <span className="text-muted-foreground ml-2 text-xs">{tx("gr.belum_ada_di_library")}</span>}
                        <p className="text-muted-foreground">{r.note_id ?? r.meaning_id}</p>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-muted-foreground text-sm">{tx("gr.belum_ada_pola_terkait")}</p>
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
                  <p className="text-muted-foreground text-sm">{tx("gr.belum_ada_tips")}</p>
                )}
                <OriginBadge origin={fo.exam_tips} />
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>


        <Card className="py-4">
          <CardContent className="space-y-3 px-4 text-sm">
            <h3 className="flex items-center gap-2 font-semibold">
              <FileText className="size-4" /> {tx("gr.sumber")}
            </h3>
            {g.sources.length ? (
              <ul className="space-y-2" data-testid="grammar-sources">
                {g.sources.map((s, i) => (
                  <li key={i} className="rounded-md border p-2">
                    <span className="font-medium">{s.filename}</span>
                    {s.page && <span className="text-muted-foreground"> {tx("gr.hal")} {s.page}</span>}
                    {s.section && <span className="text-muted-foreground"> · {s.section}</span>}
                    {s.personal && <Badge variant="secondary" className="ml-2 text-[10px]">{tx("gr.pribadi")}</Badge>}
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
                {g.owned ? tx("gr.ditambahkan_manual_tanpa_dokumen_sumber") : tx("gr.contoh_bawaan_aplikasi_ditulis_orisinal")}
              </p>
            )}
            <h3 className="flex items-center gap-2 pt-2 font-semibold">
              <BookOpen className="size-4" /> {tx("gr.catatan_pribadi")}
            </h3>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={tx("gr.tulis_catatanmu_tentang_pola_ini")} rows={3} data-testid="grammar-note" />
            <Button size="sm" variant="outline" disabled={busy || note === (g.state.note ?? "")} onClick={() => void setState({ note }, tx("gr.catatan_disimpan"))}>
              {tx("gr.simpan_catatan")}
            </Button>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-4">
        <Card className="py-4">
          <CardContent className="space-y-2 px-4">
            <h3 className="flex items-center gap-2 font-semibold">
              <Lightbulb className="size-4 text-amber-500" /> {tx("gr.tips_belajar")}
            </h3>
            {[
              g.formation && tx("gr.hafalkan_rumusnya_formation", { formation: g.formation }),
              g.examples.length > 0 && tx("gr.baca_contoh_kalimat_dengan_suara"),
              g.similar[0] && tx("gr.bandingkan_dengan_pattern", { pattern: g.similar[0].pattern }),
              tx("gr.tandai_status_dikuasai_bila_sudah"),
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
              <Link2 className="size-4" /> {tx("gr.terkait_dengan")}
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
              <p className="text-muted-foreground text-sm">{tx("gr.belum_ada")}</p>
            )}
          </CardContent>
        </Card>
        {g.question_count > 0 && (
          <Button asChild size="sm" className="w-full">
            <Link href={`/questions?grammar_id=${g.id}`}>{tx("gr.lihat")} {g.question_count} {tx("gr.soal_latihan")}</Link>
          </Button>
        )}
      </div>
    </div>
  );
}
