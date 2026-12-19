"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Bookmark, BookmarkCheck, Clock, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { api } from "@/lib/api";
import { cardSchema, type StudyCard } from "@/lib/card-schemas";
import {
  COLLECT_SAVED_EVENT,
  recentSchema,
  SOURCE_LABEL,
  STATUS_LABEL,
  type CardCollection,
  type CollectKind,
} from "@/lib/collect-schemas";
import { useI18n } from "@/lib/i18n/auth-i18n";
import { learnerQuestionPath } from "@/lib/question-links";

const fmt = (s: string) => new Date(s).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });

/** Status belajar dan konteks tempat kata/kanji ini dikoleksi. Ditampilkan di halaman Library. */
export function CollectionPanel({ collection, onChange }: { collection: CardCollection; onChange?: () => void }) {
  const { t: tx } = useI18n();
  const [card, setCard] = useState<StudyCard>(collection.card);
  const [contexts, setContexts] = useState(collection.contexts);

  async function patch(body: Record<string, unknown>) {
    try {
      setCard(await api(`/cards/${card.id}`, cardSchema, { method: "PATCH", body }));
      onChange?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("col.gagal_menyimpan"));
    }
  }

  async function removeContext(id: string) {
    try {
      await api(`/collect/contexts/${id}`, null, { method: "DELETE" });
      setContexts((xs) => xs.filter((x) => x.id !== id));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("col.gagal_menghapus"));
    }
  }

  const d = card.details as Record<string, unknown>;
  const examples = Array.isArray(d.examples) ? (d.examples as { ja: string; id?: string }[]) : [];
  const forms = Array.isArray(d.forms) ? (d.forms as string[]) : [];
  return (
    <section className="space-y-3 rounded-md border p-3" data-testid="collection-panel">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-medium">{tx("col.koleksi_kamu")}</p>
        <NativeSelect
          value={card.status}
          onChange={(e) => void patch({ status: e.target.value })}
          className="h-8 w-44 text-xs"
          aria-label={tx("col.status_belajar")}
          data-testid="collection-status"
        >
          {Object.entries(STATUS_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </NativeSelect>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={card.bookmarked ? tx("col.hapus_bookmark") : tx("col.bookmark")}
          onClick={() => void patch({ bookmarked: !card.bookmarked })}
        >
          {card.bookmarked ? <BookmarkCheck className="text-primary" /> : <Bookmark />}
        </Button>
        {card.tags.map((t) => (
          <Badge key={t} variant="secondary">
            #{t}
          </Badge>
        ))}
        <span className="text-muted-foreground ml-auto text-xs">
          {card.srs ? tx("col.reviewedN", { n: card.srs.repetitions }) : tx("col.notReviewed")} · {tx("col.statusNote")}
        </span>
      </div>
      {card.note && <p className="text-sm">📝 {card.note}</p>}
      {forms.length > 0 && (
        <p className="text-muted-foreground text-xs">
          {tx("col.bentuk_yang_pernah_kamu_temukan")} <span lang="ja">{forms.join("、")}</span>
        </p>
      )}
      {typeof d.usage_id === "string" && d.usage_id && <p className="text-sm">{d.usage_id}</p>}
      {examples.length > 0 && (
        <ul className="space-y-1 text-sm">
          {examples.slice(0, 6).map((x, i) => (
            <li key={i}>
              <span lang="ja">{x.ja}</span>
              {x.id && <span className="text-muted-foreground"> · {x.id}</span>}
            </li>
          ))}
        </ul>
      )}
      <div>
        <p className="text-muted-foreground mb-1 text-xs">{tx("col.foundIn", { n: contexts.length })}</p>
        {contexts.length === 0 ? (
          <p className="text-muted-foreground text-sm">{tx("col.belum_ada_konteks_seleksi_kata")}</p>
        ) : (
          <ul className="divide-y rounded-md border text-sm" data-testid="collection-contexts">
            {contexts.map((c) => (
              <li key={c.id} className="flex gap-2 p-2">
                <div className="min-w-0 flex-1 space-y-0.5">
                  {c.sentence && (
                    <p lang="ja" className="leading-relaxed">
                      {c.sentence}
                    </p>
                  )}
                  {c.translation_id && (
                    <p className="text-muted-foreground">
                      {c.translation_id}
                      {c.translation_origin === "ai_generated" && <span className="ml-1 text-xs text-amber-700">{tx("col.ai_perlu_dicek")}</span>}
                    </p>
                  )}
                  <p className="text-muted-foreground flex flex-wrap items-center gap-1 text-xs">
                    <Clock className="size-3" /> {fmt(c.created_at)} · {SOURCE_LABEL[c.source_module] ?? c.source_module}
                    {c.source_label && ` · ${c.source_label}`}
                    {c.selected_text && (
                      <>
                        {" "}
                        · {tx("col.selected")} <span lang="ja">{c.selected_text}</span>
                      </>
                    )}
                    {c.question_id && (
                      <Link href={learnerQuestionPath(c.question_id)} className="text-primary underline-offset-2 hover:underline">
                        {tx("col.buka_soal")}
                      </Link>
                    )}
                  </p>
                </div>
                <Button size="icon-sm" variant="ghost" aria-label={tx("col.hapus_konteks")} onClick={() => void removeContext(c.id)}>
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/** Daftar kecil "Baru dikoleksi" di atas Library. Memuat ulang otomatis setelah ada entri baru disimpan. */
export function RecentCollected({ kind }: { kind: CollectKind }) {
  const { t: tx } = useI18n();
  const [items, setItems] = useState<{ card: StudyCard; sentence: string | null; source: string }[] | null>(null);

  useEffect(() => {
    const load = () =>
      api(`/collect/recent?kind=${kind}&limit=8`, recentSchema)
        .then((r) =>
          setItems(
            r.items.map((x) => ({
              card: x.card,
              sentence: x.last_context?.sentence ?? null,
              source: SOURCE_LABEL[x.last_context?.source_module ?? "other"] ?? "",
            })),
          ),
        )
        .catch(() => setItems([]));
    void load();
    window.addEventListener(COLLECT_SAVED_EVENT, load);
    return () => window.removeEventListener(COLLECT_SAVED_EVENT, load);
  }, [kind]);

  if (!items || items.length === 0) return null;
  return (
    <section className="mb-4" data-testid="recent-collected">
      <p className="text-muted-foreground mb-1.5 text-xs font-medium">{tx("col.baru_dikoleksi")}</p>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {items.map(({ card, sentence, source }) => (
          <Link
            key={card.id}
            href={kind === "kanji" ? `/library/kanji/${encodeURIComponent(card.term)}` : `/library/vocabulary?tab=my&q=${encodeURIComponent(card.term)}`}
            className="hover:bg-muted/50 w-48 shrink-0 rounded-md border p-2"
            title={sentence ?? undefined}
          >
            <span className="flex items-baseline gap-1.5">
              <span lang="ja" className="text-lg font-medium">
                {card.term}
              </span>
              {card.reading && (
                <span lang="ja" className="text-muted-foreground truncate text-xs">
                  {card.reading}
                </span>
              )}
            </span>
            <span className="block truncate text-xs">{card.meaning_id}</span>
            <span className="text-muted-foreground block truncate text-[11px]">
              {STATUS_LABEL[card.status]} · {source}
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
