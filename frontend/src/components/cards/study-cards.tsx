"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  BookmarkPlus,
  CheckCircle2,
  Layers,
  Loader2,
  Pencil,
  Search,
  Trash2,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import {
  CARD_KIND_LABEL,
  cardListSchema,
  cardSchema,
  cardStatsSchema,
  type CardKind,
  type CardStats,
  type StudyCard,
} from "@/lib/card-schemas";
import { FlashcardReview } from "./flashcard-review";

const PAGE = 50;

function strList(v: unknown): string[] {
  return Array.isArray(v)
    ? v.filter((x): x is string => typeof x === "string")
    : [];
}

export function CardDetails({ card }: { card: StudyCard }) {
  const d = card.details;
  if (card.kind === "kanji") {
    const on = strList(d.onyomi);
    const kun = strList(d.kunyomi);
    const words = strList(d.words);
    return (
      <div className="text-muted-foreground space-y-0.5 text-xs" lang="ja">
        {(on.length > 0 || kun.length > 0) && (
          <p>
            音 {on.join("・") || "-"} / 訓 {kun.join("・") || "-"}
          </p>
        )}
        {words.length > 0 && <p>{words.join("、")}</p>}
      </div>
    );
  }
  const note = typeof d.note_id === "string" ? d.note_id : null;
  const ex = typeof d.example_ja === "string" ? d.example_ja : null;
  return (
    <div className="text-muted-foreground space-y-0.5 text-xs">
      {note && <p>{note}</p>}
      {ex && <p lang="ja">{ex}</p>}
    </div>
  );
}

export function OriginBadge({ origin }: { origin: string }) {
  if (origin !== "ai_generated") return null;
  return (
    <Badge
      variant="outline"
      className="border-violet-300 text-violet-700 dark:text-violet-300"
      title="Dibuat AI dari pembahasan soal. Cek arti dan bacaannya, lalu tandai sudah dicek."
    >
      Dari AI, perlu dicek
    </Badge>
  );
}

type Draft = {
  id?: string;
  kind: CardKind;
  term: string;
  reading: string;
  meaning_id: string;
  note: string;
};
const EMPTY: Draft = {
  kind: "vocabulary",
  term: "",
  reading: "",
  meaning_id: "",
  note: "",
};

export function StudyCards() {
  const params = useSearchParams();
  const [kind, setKind] = useState<"" | CardKind>("");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<StudyCard[] | null>(null);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<CardStats | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [reviewing, setReviewing] = useState(params.get("review") === "1");

  const load = useCallback(
    async (append = false, offset = 0) => {
      const sp = new URLSearchParams({
        limit: String(PAGE),
        offset: String(offset),
      });
      if (kind) sp.set("kind", kind);
      if (query) sp.set("q", query);
      try {
        const [list, st] = await Promise.all([
          api(`/cards?${sp}`, cardListSchema),
          api("/cards/stats", cardStatsSchema),
        ]);
        setItems((prev) =>
          append && prev ? [...prev, ...list.items] : list.items,
        );
        setTotal(list.total);
        setStats(st);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Gagal memuat kartu");
        setItems((prev) => prev ?? []);
      }
    },
    [kind, query],
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- memuat data saat filter berubah
    void load();
  }, [load]);

  async function submit() {
    if (!draft) return;
    setBusy(true);
    try {
      if (draft.id) {
        await api(`/cards/${draft.id}`, cardSchema, {
          method: "PATCH",
          body: {
            reading: draft.reading,
            meaning_id: draft.meaning_id,
            note: draft.note,
            verified: true,
          },
        });
        toast.success("Kartu diperbarui dan ditandai sudah dicek");
      } else {
        await api("/cards", cardSchema, {
          method: "POST",
          body: {
            kind: draft.kind,
            term: draft.term,
            reading: draft.reading,
            meaning_id: draft.meaning_id,
            note: draft.note || null,
          },
        });
        toast.success("Kartu disimpan");
      }
      setDraft(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menyimpan");
    } finally {
      setBusy(false);
    }
  }

  async function verify(c: StudyCard) {
    try {
      await api(`/cards/${c.id}`, cardSchema, {
        method: "PATCH",
        body: { verified: true },
      });
      setItems(
        (prev) =>
          prev?.map((x) => (x.id === c.id ? { ...x, origin: "user" } : x)) ??
          null,
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal");
    }
  }

  async function remove(c: StudyCard) {
    if (
      !window.confirm(
        `Hapus kartu ${c.term}? Riwayat hafalannya ikut terhapus.`,
      )
    )
      return;
    try {
      await api(`/cards/${c.id}`, null, { method: "DELETE" });
      toast.success("Kartu dihapus");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menghapus");
    }
  }

  if (reviewing) {
    return (
      <FlashcardReview
        kind={kind || null}
        onExit={() => {
          setReviewing(false);
          void load();
        }}
      />
    );
  }

  const toReview = (stats?.due_now ?? 0) + (stats?.new ?? 0);

  return (
    <div>
      <PageHeader
        title="Kosakata & Kanji"
        description="Buku hafalan pribadimu. Simpan kata dan kanji dari pembahasan AI di tiap soal, atau tambah sendiri, lalu hafalkan dengan flashcard berjadwal (SM-2)."
        actions={
          <>
            <Button variant="outline" onClick={() => setDraft({ ...EMPTY })}>
              <BookmarkPlus /> Tambah
            </Button>
            <Button
              onClick={() => setReviewing(true)}
              disabled={toReview === 0}
              data-testid="start-review"
            >
              <Layers /> Hafalkan ({toReview})
            </Button>
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Kosakata" value={stats?.vocabulary} />
        <Stat label="Kanji" value={stats?.kanji} />
        <Stat label="Jatuh tempo" value={stats?.due_now} />
        <Stat label="Belum pernah dihafal" value={stats?.new} />
      </div>

      <form
        className="mb-4 flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(q.trim());
        }}
      >
        <NativeSelect
          value={kind}
          onChange={(e) => setKind(e.target.value as "" | CardKind)}
          aria-label="Jenis kartu"
          className="sm:w-40"
        >
          <option value="">Semua jenis</option>
          <option value="vocabulary">Kosakata</option>
          <option value="kanji">Kanji</option>
        </NativeSelect>
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Cari kata, bacaan, atau arti"
          className="flex-1"
        />
        <Button type="submit" variant="secondary">
          <Search /> Cari
        </Button>
      </form>

      {items === null ? (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <Card>
          <CardContent className="text-muted-foreground py-10 text-center text-sm">
            {query || kind ? (
              "Tidak ada kartu yang cocok."
            ) : (
              <>
                Belum ada kartu. Buka soal di{" "}
                <Link href="/questions" className="underline">
                  Question Bank
                </Link>
                , tekan &quot;Jelaskan dengan AI&quot;, lalu tekan &quot;Simpan
                semua&quot; di bagian kosakata dan kanji.
              </>
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          <p className="text-muted-foreground mb-2 text-xs">{total} kartu</p>
          <ul className="divide-y rounded-md border" data-testid="card-list">
            {items.map((c) => (
              <li key={c.id} className="flex items-start gap-3 p-3">
                <div className="w-28 shrink-0" lang="ja">
                  {c.kind === "kanji" ? (
                    <span className="text-3xl">{c.term}</span>
                  ) : (
                    <ruby className="text-lg font-medium">
                      {c.term}
                      <rt>{c.reading}</rt>
                    </ruby>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1 text-sm">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="secondary">{CARD_KIND_LABEL[c.kind]}</Badge>
                    <OriginBadge origin={c.origin} />
                    {c.srs?.due_at && (
                      <span className="text-muted-foreground text-xs">
                        Review berikutnya{" "}
                        {new Date(c.srs.due_at).toLocaleDateString("id-ID", {
                          day: "numeric",
                          month: "short",
                        })}
                      </span>
                    )}
                  </div>
                  <p>{c.meaning_id}</p>
                  <CardDetails card={c} />
                  {c.note && (
                    <p className="text-xs italic">Catatan: {c.note}</p>
                  )}
                  {c.source_question_id && (
                    <Link
                      href={`/questions/${c.source_question_id}`}
                      className="text-muted-foreground text-xs underline"
                    >
                      Lihat soal asal
                    </Link>
                  )}
                </div>
                <div className="flex shrink-0 gap-1">
                  {c.origin === "ai_generated" && (
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-8"
                      onClick={() => void verify(c)}
                      aria-label={`Tandai ${c.term} sudah dicek`}
                      title="Tandai sudah dicek"
                    >
                      <CheckCircle2 />
                    </Button>
                  )}
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    aria-label={`Ubah ${c.term}`}
                    onClick={() =>
                      setDraft({
                        id: c.id,
                        kind: c.kind,
                        term: c.term,
                        reading: c.reading,
                        meaning_id: c.meaning_id,
                        note: c.note ?? "",
                      })
                    }
                  >
                    <Pencil />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    aria-label={`Hapus ${c.term}`}
                    onClick={() => void remove(c)}
                  >
                    <Trash2 />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          {items.length < total && (
            <div className="mt-3 text-center">
              <Button
                variant="outline"
                onClick={() => void load(true, items.length)}
              >
                Muat lagi
              </Button>
            </div>
          )}
        </>
      )}

      <Dialog open={draft !== null} onOpenChange={(o) => !o && setDraft(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {draft?.id ? `Ubah kartu ${draft.term}` : "Tambah kartu"}
            </DialogTitle>
            <DialogDescription>
              {draft?.id
                ? "Menyimpan perubahan juga menandai kartu sudah kamu cek."
                : "Kartu yang kamu ketik sendiri tidak ditandai sebagai buatan AI."}
            </DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="space-y-3">
              {!draft.id && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="card-kind">Jenis</Label>
                    <NativeSelect
                      id="card-kind"
                      value={draft.kind}
                      onChange={(e) =>
                        setDraft({ ...draft, kind: e.target.value as CardKind })
                      }
                    >
                      <option value="vocabulary">Kosakata</option>
                      <option value="kanji">Kanji</option>
                    </NativeSelect>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="card-term">
                      {draft.kind === "kanji" ? "Kanji" : "Kata"}
                    </Label>
                    <Input
                      id="card-term"
                      lang="ja"
                      value={draft.term}
                      maxLength={64}
                      onChange={(e) =>
                        setDraft({ ...draft, term: e.target.value })
                      }
                    />
                  </div>
                </div>
              )}
              <div className="space-y-1">
                <Label htmlFor="card-reading">Bacaan</Label>
                <Input
                  id="card-reading"
                  lang="ja"
                  value={draft.reading}
                  maxLength={128}
                  onChange={(e) =>
                    setDraft({ ...draft, reading: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="card-meaning">Arti</Label>
                <Input
                  id="card-meaning"
                  value={draft.meaning_id}
                  onChange={(e) =>
                    setDraft({ ...draft, meaning_id: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="card-note">Catatan (opsional)</Label>
                <Textarea
                  id="card-note"
                  value={draft.note}
                  rows={2}
                  onChange={(e) => setDraft({ ...draft, note: e.target.value })}
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)}>
              Batal
            </Button>
            <Button
              onClick={() => void submit()}
              disabled={
                busy || !draft?.term.trim() || !draft?.meaning_id.trim()
              }
            >
              {busy && <Loader2 className="animate-spin" />} Simpan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number | undefined }) {
  return (
    <Card>
      <CardContent className="p-3">
        <p className="text-muted-foreground text-xs">{label}</p>
        <p className="text-2xl font-semibold">{value ?? "-"}</p>
      </CardContent>
    </Card>
  );
}
