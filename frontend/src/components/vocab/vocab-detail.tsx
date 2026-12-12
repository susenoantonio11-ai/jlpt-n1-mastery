"use client";

import Link from "next/link";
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
  const [d, setD] = useState<VocabDetail | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset/muat ulang saat input berubah
    setD(null);
    if (!target) return;
    api(url(target), detailSchema)
      .then(setD)
      .catch((e) => toast.error(e instanceof Error ? e.message : "Gagal memuat"));
  }, [target]);

  async function run(fn: () => Promise<VocabDetail | void>, ok?: string) {
    setBusy(true);
    try {
      const out = await fn();
      if (out) setD(out);
      emitVocabChanged();
      if (ok) toast.success(ok);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menyimpan");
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
              <DialogTitle>Memuat kosakata…</DialogTitle>
              <DialogDescription className="sr-only">Detail kosakata</DialogDescription>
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
                    {d.in_collection ? (d.source === "automatic" ? "Otomatis (database JLPT)" : "Manual") : "Database JLPT"}
                  </span>
                  <StatusBadge status={d.status} />
                </div>
              </DialogDescription>
            </DialogHeader>

            <div className="grid gap-3 sm:grid-cols-2">
              <section className="rounded-lg border p-3">
                <h3 className="text-muted-foreground mb-1 text-xs font-semibold tracking-wide uppercase">Arti (Indonesia)</h3>
                {d.meaning_id ? (
                  <p data-testid="meaning-id">
                    {d.meaning_id}
                    <AiTag origin={d.meaning_id_origin} />
                  </p>
                ) : (
                  <p className="text-muted-foreground text-sm">Belum ada. Lengkapi lewat tombol &quot;Lengkapi arti Indonesia&quot; di set, atau edit setelah disimpan.</p>
                )}
                {d.meaning_id_origin === "ai_generated" && <p className="mt-1 text-[11px] text-amber-700">Dibuat AI, perlu dicek.</p>}
              </section>
              <section className="rounded-lg border p-3">
                <h3 className="text-muted-foreground mb-1 text-xs font-semibold tracking-wide uppercase">Meaning (English)</h3>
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
              <h3 className="mb-2 text-sm font-semibold">Contoh kalimat</h3>
              {d.examples.length === 0 && <p className="text-muted-foreground text-sm">Belum ada contoh kalimat.</p>}
              <ul className="space-y-2">
                {d.examples.map((ex, i) => (
                  <li key={i} className="bg-muted/40 rounded-lg border p-3" data-testid="example">
                    <div className="flex items-start gap-2">
                      <p lang="ja" className="text-lg">
                        {ex.ja}
                      </p>
                      <SpeakButton text={ex.ja} label="Dengarkan kalimat" />
                    </div>
                    {ex.reading && (
                      <p lang="ja" className="text-sm text-sky-700 dark:text-sky-300" title="Bacaan otomatis, bisa keliru">
                        {ex.reading}
                      </p>
                    )}
                    <p className="mt-1 text-sm">
                      <span className="text-muted-foreground mr-1 text-xs font-semibold">ID</span>
                      {ex.id || <span className="text-muted-foreground">belum ada terjemahan</span>}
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
                        ? `Tatoeba #${ex.source_ref?.split("_")[0] ?? ""} (CC BY 2.0 FR) · bacaan otomatis`
                        : ex.source === "question"
                          ? "Dari soal yang kamu simpan"
                          : ex.source === "ai"
                            ? "Dibuat AI, perlu dicek"
                            : "Ditulis sendiri"}
                    </p>
                  </li>
                ))}
              </ul>
            </section>

            {d.questions.length > 0 && (
              <section>
                <h3 className="mb-2 text-sm font-semibold">Ditemukan di Bank Soal</h3>
                <ul className="divide-y rounded-md border text-sm" data-testid="question-refs">
                  {d.questions.map((q) => (
                    <li key={q.id}>
                      <Link href={`/questions/${q.id}`} className="hover:bg-muted/50 block p-2">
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
                <h3 className="mb-1 font-semibold">Catatan</h3>
                <p className="whitespace-pre-wrap">{d.note}</p>
              </section>
            )}

            <div className="flex flex-wrap items-center gap-2 border-t pt-3">
              {!d.in_collection && d.vocabulary_id && (
                <Button
                  size="sm"
                  disabled={busy}
                  data-testid="collect"
                  onClick={() => run(() => api(`/vocab/words/${d.vocabulary_id}/collect`, detailSchema, { method: "POST" }), "Ditambahkan ke My Vocabulary")}
                >
                  <Plus className="size-4" /> Simpan ke koleksi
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
                  {s === "new" ? "Tandai Baru" : s === "learning" ? "Tandai Learning" : "Tandai Mastered"}
                </Button>
              ))}
              <BookmarkButton on={d.bookmarked} disabled={busy} onToggle={() => setState({ bookmarked: !d.bookmarked })} />
              {d.card_id && (
                <div className="ml-auto flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => onEdit(d)} data-testid="edit-word">
                    <Pencil className="size-4" /> Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-destructive"
                    disabled={busy}
                    onClick={() => {
                      if (!window.confirm(`Hapus ${d.term} dari koleksi? Progres belajarnya ikut terhapus.`)) return;
                      void run(async () => {
                        await api(`/vocab/my/${d.card_id}`, null, { method: "DELETE" });
                        onClose();
                      }, "Dihapus dari koleksi");
                    }}
                  >
                    <Trash2 className="size-4" /> Hapus
                  </Button>
                </div>
              )}
            </div>
            <p className="text-muted-foreground text-[11px] leading-snug">
              Status: {d.status ? STATUS_LABEL[d.status] : "belum dikoleksi"}. {d.attribution}
            </p>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
