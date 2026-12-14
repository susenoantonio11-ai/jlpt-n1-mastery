"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { api } from "@/lib/api";
import {
  CARD_KIND_LABEL,
  cardSchema,
  type CardKind,
  type StudyCard,
} from "@/lib/card-schemas";
import { z } from "zod";
import { CardDetails, OriginBadge } from "./study-cards";
import { tNow, useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";

const GRADES = [
  { grade: "again", variant: "destructive" as const },
  { grade: "hard", variant: "outline" as const },
  { grade: "good", variant: "secondary" as const },
  { grade: "easy", variant: "default" as const },
];

export function FlashcardReview({
  kind,
  onExit,
  dueOnly = false,
}: {
  kind: CardKind | null;
  onExit: () => void;
  /** true = hanya kartu yang jatuh tempo (spaced repetition), tanpa kartu baru. */
  dueOnly?: boolean;
}) {
  const { t: tx } = useI18n();
  const [queue, setQueue] = useState<StudyCard[] | null>(null);
  const [done, setDone] = useState(0);
  const [total, setTotal] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api(
      `/cards/review?limit=30${kind ? `&kind=${kind}` : ""}${dueOnly ? "&due_only=true" : ""}`,
      z.array(cardSchema),
    )
      .then((r) => {
        setQueue(r);
        setTotal(r.length);
      })
      .catch((e) => {
        toast.error(e instanceof Error ? e.message : tNow("cards2.gagal_memuat_kartu"));
        setQueue([]);
      });
  }, [kind, dueOnly]);

  const card = queue?.[0];

  async function grade(g: string) {
    if (!card) return;
    setBusy(true);
    try {
      await api(`/cards/${card.id}/review`, cardSchema, {
        method: "POST",
        body: { grade: g },
      });
      setFlipped(false);
      // "Lupa" mengulang kartu di akhir sesi, kartu lain selesai untuk hari ini
      setQueue((q) =>
        q ? (g === "again" ? [...q.slice(1), q[0]] : q.slice(1)) : q,
      );
      if (g !== "again") setDone((d) => d + 1);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("cards2.gagal_menyimpan"));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (busy || !card) return;
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        setFlipped(true);
      } else if (flipped && ["1", "2", "3", "4"].includes(e.key)) {
        void grade(GRADES[Number(e.key) - 1].grade);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="mx-auto max-w-xl">
      <Button variant="ghost" className="mb-4" onClick={onExit}>
        <ArrowLeft /> {tx("cards2.kembali_ke_daftar")}
      </Button>
      {queue === null ? (
        <Loader2 className="mx-auto animate-spin" />
      ) : !card ? (
        <Card>
          <CardContent className="space-y-3 py-10 text-center">
            <p className="text-lg font-medium">{tx("cards2.sesi_selesai")}</p>
            <p className="text-muted-foreground text-sm">
              {total
                ? tx("cards2.done_kartu_dihafal_kartu_akan", { done })
                : tx("cards2.tidak_ada_kartu_yang_perlu")}
            </p>
            <Button onClick={onExit}>{tx("cards2.kembali")}</Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <Progress value={total ? (done / total) * 100 : 0} className="mb-3" />
          <p className="text-muted-foreground mb-2 text-center text-xs">
            {tx("common.xOfY", { x: done, y: total })} {tx("cards2.selesai_spasi_untuk_membalik_1")}
          </p>
          <Card data-testid="flashcard">
            <CardContent className="flex min-h-64 flex-col items-center justify-center gap-3 py-8 text-center">
              <div className="flex gap-1.5">
                <Badge variant="secondary">{CARD_KIND_LABEL[card.kind]}</Badge>
                <OriginBadge origin={card.origin} />
              </div>
              <p
                className={
                  card.kind === "kanji" ? "text-7xl" : "text-4xl font-medium"
                }
                lang="ja"
              >
                {card.term}
              </p>
              {flipped ? (
                <div className="space-y-2">
                  {card.reading && (
                    <p className="text-xl" lang="ja">
                      {card.reading}
                    </p>
                  )}
                  <p className="text-lg">
                    {card.meaning_id ||
                      (typeof card.details.meaning_en === "string" && card.details.meaning_en) ||
                      tx("cards2.arti_belum_diisi")}
                  </p>
                  <CardDetails card={card} />
                  {card.note && (
                    <p className="text-xs italic">{tx("cards2.catatan")} {card.note}</p>
                  )}
                  <Link
                    href={card.kind === "kanji" ? `/cards/kanji/${encodeURIComponent(card.term)}` : `/cards/word/${card.id}`}
                    className="inline-block text-xs font-medium text-[#a3172a] underline-offset-2 hover:underline dark:text-[#ffb3b9]"
                    target="_blank"
                    data-testid="flashcard-detail"
                  >
                    {card.kind === "kanji" ? tx("cards2.lihat_detail_urutan_coretan") : tx("cards2.lihat_detail_kata")}
                  </Link>
                </div>
              ) : (
                <Button
                  variant="outline"
                  onClick={() => setFlipped(true)}
                  data-testid="flip"
                >
                  {tx("cards2.tampilkan_jawaban")}
                </Button>
              )}
            </CardContent>
          </Card>
          {flipped && (
            <div className="mt-3 grid grid-cols-4 gap-2">
              {GRADES.map((g, i) => (
                <Button
                  key={g.grade}
                  variant={g.variant}
                  disabled={busy}
                  onClick={() => void grade(g.grade)}
                >
                  {i + 1}. {tx(`enum.grade.${g.grade}` as I18nKey)}
                </Button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
