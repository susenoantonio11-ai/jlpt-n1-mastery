"use client";

import Link from "next/link";
import { localizeAttribution } from "@/lib/i18n/server-text";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { detailSchema, emitVocabChanged, STATUS_LABEL, type VocabDetail } from "@/lib/vocab-schemas";
import { AiTag, BookmarkButton, LevelBadge, SpeakButton, StatusBadge, Term } from "./vocab-bits";
import { tNow, useI18n } from "@/lib/i18n/auth-i18n";
import { learnerQuestionPath } from "@/lib/question-links";

export type DetailTarget = { vocabulary_id?: string | null; card_id?: string | null } | null;

function url(t: NonNullable<DetailTarget>) {
  return t.card_id ? `/vocab/my/${t.card_id}` : `/vocab/words/${t.vocabulary_id}`;
}

export function VocabDetailDialog({
  target,
  onClose,
  onEdit,
}: {
  target: DetailTarget;
  onClose: () => void;
  onEdit: (d: VocabDetail) => void;
}) {
  const { t: tx } = useI18n();
  const [d, setD] = useState<VocabDetail | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset/muat ulang saat input berubah
    setD(null);
    if (!target) return;
    api(url(target), detailSchema)
      .then(setD)
      .catch((e) => toast.error(e instanceof Error ? e.message : tNow("kt.gagal_memuat")));
  }, [target]);

  async function run(fn: () => Promise<VocabDetail | void>, ok?: string) {
    setBusy(true);
    try {
      const out = await fn();
      if (out) setD(out);
      emitVocabChanged();
      if (ok) toast.success(ok);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("kt.gagal_menyimpan"));
    } finally {
      setBusy(false);
    }
  }

  function setState(patch: { status?: string; bookmarked?: boolean }) {
    if (!d) return;
    if (d.card_id) return run(() => api(`/vocab/my/${d.card_id}`, detailSchema, { method: "PATCH", body: patch }));
    return run(() => api(`/vocab/words/${d.vocabulary_id}/state`, detailSchema, { method: "PUT", body: patch }));
  }

  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" data-testid="vocab-detail">
        {!d ? (
          <div className="space-y-3">
            <DialogHeader>
              <DialogTitle>{tx("kt.memuat_kosakata")}</DialogTitle>
              <DialogDescription className="sr-only">{tx("kt.detail_kosakata")}</DialogDescription>
            </DialogHeader>
            <Skeleton className="h-16 w-1/2" />
            <Skeleton className="h-32 w-full" />
          </div>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="flex flex-wrap items-center gap-3">
                <Term term={d.term} reading={d.reading} size="lg" />
                <SpeakButton text={d.reading || d.term} />
              </DialogTitle>
              <DialogDescription asChild>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  {d.romaji && <span className="text-muted-foreground italic">{d.romaji}</span>}
                  <LevelBadge level={d.jlpt_level} />
                  {d.category_label && <span className="text-muted-foreground">{d.category_label}</span>}
                  <span className="text-muted-foreground">·</span>
                  <span className="text-muted-foreground">
                    {d.in_collection ? (d.source === "automatic" ? tx("kt.otomatis_database_jlpt") : tx("kt.manual")) : tx("kt.database_jlpt")}
                  </span>
                  <StatusBadge status={d.status} />
                </div>
              </DialogDescription>
            </DialogHeader>

            <div className="grid gap-3 sm:grid-cols-2">
              <section className="rounded-lg border p-3">
                <h3 className="text-muted-foreground mb-1 text-xs font-semibold tracking-wide uppercase">{tx("kt.arti_indonesia_p")}</h3>
                {d.meaning_id ? (
                  <p data-testid="meaning-id">
                    {d.meaning_id}
                    <AiTag origin={d.meaning_id_origin} />
                  </p>
                ) : (
                  <p className="text-muted-foreground text-sm">{tx("kt.belum_ada_lengkapi_lewat_tombol")}</p>
                )}
                {d.meaning_id_origin === "ai_generated" && <p className="mt-1 text-[11px] text-amber-700">{tx("kt.dibuat_ai_perlu_dicek")}</p>}
              </section>
              <section className="rounded-lg border p-3">
                <h3 className="text-muted-foreground mb-1 text-xs font-semibold tracking-wide uppercase">{tx("kt.meaning_english")}</h3>
                {d.meanings_en.length ? (
                  <ol className="list-decimal space-y-0.5 pl-4 text-sm" data-testid="meaning-en">
                    {d.meanings_en.map((m) => (
                      <li key={m}>{m}</li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-muted-foreground text-sm">-</p>
                )}
              </section>
            </div>

            <section>
              <h3 className="mb-2 text-sm font-semibold">{tx("kt.contoh_kalimat")}</h3>
              {d.examples.length === 0 && <p className="text-muted-foreground text-sm">{tx("kt.belum_ada_contoh_kalimat")}</p>}
              <ul className="space-y-2">
                {d.examples.map((ex, i) => (
                  <li key={i} className="bg-muted/40 rounded-lg border p-3" data-testid="example">
                    <div className="flex items-start gap-2">
                      <p lang="ja" className="text-lg">
                        {ex.ja}
                      </p>
                      <SpeakButton text={ex.ja} label={tx("kt.dengarkan_kalimat")} />
                    </div>
                    {ex.reading && (
                      <p lang="ja" className="text-sm text-sky-700 dark:text-sky-300" title={tx("kt.bacaan_otomatis_bisa_keliru")}>
                        {ex.reading}
                      </p>
                    )}
                    <p className="mt-1 text-sm">
                      <span className="text-muted-foreground mr-1 text-xs font-semibold">ID</span>
                      {ex.id || <span className="text-muted-foreground">{tx("kt.belum_ada_terjemahan")}</span>}
                      <AiTag origin={ex.id_origin} />
                    </p>
                    {ex.en && (
                      <p className="text-muted-foreground text-sm">
                        <span className="mr-1 text-xs font-semibold">EN</span>
                        {ex.en}
                      </p>
                    )}
                    <p className="text-muted-foreground mt-1 text-[11px]">
                      {ex.source === "tatoeba"
                        ? `Tatoeba #${ex.source_ref?.split("_")[0] ?? ""} (CC BY 2.0 FR) · ${tx("kt.autoReading")}`
                        : ex.source === "question"
                          ? tx("kt.dari_soal_yang_kamu_simpan")
                          : ex.source === "ai"
                            ? tx("kt.dibuat_ai_perlu_dicek2")
                            : tx("kt.ditulis_sendiri")}
                    </p>
                  </li>
                ))}
              </ul>
            </section>

            {d.questions.length > 0 && (
              <section>
                <h3 className="mb-2 text-sm font-semibold">{tx("kt.ditemukan_di_bank_soal")}</h3>
                <ul className="divide-y rounded-md border text-sm" data-testid="question-refs">
                  {d.questions.map((q) => (
                    <li key={q.id}>
                      <Link href={learnerQuestionPath(q.id)} className="hover:bg-muted/50 block p-2">
                        <span className="text-muted-foreground mr-2 font-mono text-xs">{q.code}</span>
                        <span lang="ja">{q.sentence || q.snippet}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {d.note && (
              <section className="rounded-md border p-3 text-sm">
                <h3 className="mb-1 font-semibold">{tx("kt.catatan")}</h3>
                <p className="whitespace-pre-wrap">{d.note}</p>
              </section>
            )}

            <div className="flex flex-wrap items-center gap-2 border-t pt-3">
              {!d.in_collection && d.vocabulary_id && (
                <Button
                  size="sm"
                  disabled={busy}
                  data-testid="collect"
                  onClick={() => run(() => api(`/vocab/words/${d.vocabulary_id}/collect`, detailSchema, { method: "POST" }), tx("kt.ditambahkan_ke_my_vocabulary"))}
                >
                  <Plus className="size-4" /> {tx("kt.simpan_ke_koleksi")}
                </Button>
              )}
              {(["new", "learning", "mastered"] as const).map((s) => (
                <Button
                  key={s}
                  size="sm"
                  variant={d.status === s ? "default" : "outline"}
                  disabled={busy}
                  data-testid={`mark-${s}`}
                  className={cn(d.status === s && s === "mastered" && "bg-emerald-600 hover:bg-emerald-700")}
                  onClick={() => setState({ status: s })}
                >
                  {s === "new" ? tx("kt.tandai_baru") : s === "learning" ? tx("kt.tandai_learning") : tx("kt.tandai_mastered")}
                </Button>
              ))}
              <BookmarkButton on={d.bookmarked} disabled={busy} onToggle={() => setState({ bookmarked: !d.bookmarked })} />
              {d.card_id && (
                <div className="ml-auto flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => onEdit(d)} data-testid="edit-word">
                    <Pencil className="size-4" /> {tx("kt.edit")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive"
                    disabled={busy}
                    onClick={() => {
                      if (!window.confirm(tx("kt.hapus_term_dari_koleksi_progres", { term: d.term }))) return;
                      void run(async () => {
                        await api(`/vocab/my/${d.card_id}`, null, { method: "DELETE" });
                        onClose();
                      }, tx("kt.dihapus_dari_koleksi"));
                    }}
                  >
                    <Trash2 className="size-4" /> {tx("kt.hapus")}
                  </Button>
                </div>
              )}
            </div>
            <p className="text-muted-foreground text-[11px] leading-snug">
              {tx("kt.statusLine", { status: d.status ? STATUS_LABEL[d.status] : tx("kt.belum_dikoleksi") })} {localizeAttribution(d.attribution)}
            </p>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
