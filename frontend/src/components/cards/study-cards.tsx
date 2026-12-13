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
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { VkGroups } from "./vk-groups";
import { FeaturedKanji, FeaturedVocab, LevelPills, VkHero, VkOrnaments, VkShortcuts, VkStats } from "./vk-dashboard";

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
  const [level, setLevel] = useState<number | null>(null);
  const [favorite, setFavorite] = useState(false);
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [version, setVersion] = useState(0);
  const [items, setItems] = useState<StudyCard[] | null>(null);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<CardStats | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [reviewing, setReviewing] = useState<null | "all" | "due">(params.get("review") === "1" ? "all" : null);

  // Pencarian berjalan otomatis 300 ms setelah berhenti mengetik
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(
    async (append = false, offset = 0) => {
      const sp = new URLSearchParams({
        limit: String(PAGE),
        offset: String(offset),
      });
      if (kind) sp.set("kind", kind);
      if (level) sp.set("level", String(level));
      if (favorite) sp.set("favorite", "true");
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
        if (!append) setVersion((v) => v + 1);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Gagal memuat kartu");
        setItems((prev) => prev ?? []);
      }
    },
    [kind, level, favorite, query],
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
      <div className="manabi-glass manabi-omatsuri relative pt-6">
        <SceneBackdrop theme="omatsuri" />
        <FlashcardReview
          kind={kind || null}
          dueOnly={reviewing === "due"}
          onExit={() => {
            setReviewing(null);
            void load();
          }}
        />
      </div>
    );
  }

  const toReview = (stats?.due_now ?? 0) + (stats?.new ?? 0);
  const showAll = (k: "" | CardKind, fav = false) => {
    setKind(k);
    setFavorite(fav);
    document.getElementById("koleksi")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="manabi-glass manabi-omatsuri relative pb-6">
      <SceneBackdrop theme="omatsuri" />
      <VkOrnaments />
      <div className="mx-auto max-w-[1360px] space-y-5">
        <VkHero />
        <VkStats stats={stats} />

        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <LevelPills level={level} onChange={setLevel} />
          <div className="flex flex-1 gap-2">
            <label className="relative flex-1">
              <span className="sr-only">Cari kata, bacaan, arti, atau kanji</span>
              <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Cari kata, bacaan, arti, atau kanji..."
                className="bg-card h-11 rounded-full pl-10 shadow-sm"
                data-testid="vk-search"
              />
            </label>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" className="bg-card size-11 rounded-xl" aria-label="Filter dan aksi">
                  <SlidersHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuLabel>Jenis kartu</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={kind} onValueChange={(v) => setKind(v as "" | CardKind)}>
                  <DropdownMenuRadioItem value="">Semua jenis</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="vocabulary">Kosakata</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="kanji">Kanji</DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setDraft({ ...EMPTY })}>
                  <BookmarkPlus /> Tambah kartu
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          <FeaturedVocab level={level} q={query} version={version} onAll={() => showAll("vocabulary")} />
          <FeaturedKanji level={level} q={query} version={version} onAll={() => showAll("kanji")} />
        </div>

        <VkShortcuts
          toReview={toReview}
          dueNow={stats?.due_now ?? 0}
          onFlashcard={() => (toReview ? setReviewing("all") : toast.message("Belum ada kartu untuk dihafal."))}
          onSpaced={() =>
            stats?.due_now ? setReviewing("due") : toast.message("Belum ada kartu yang jatuh tempo. Coba lagi nanti.")
          }
          onCollection={() => showAll("")}
        />

        <VkGroups
          level={level}
          favoriteCount={stats?.favorite ?? 0}
          version={version}
          onChanged={() => void load()}
          onShowFavorites={() => showAll("", true)}
        />

        <section id="koleksi" className="bg-card scroll-mt-20 rounded-3xl border p-4 sm:p-5">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-bold text-[#a3172a] dark:text-[#ffb3b9]">Koleksi Saya</h2>
              <p className="text-muted-foreground text-xs sm:text-sm">
                {items === null ? "Memuat..." : `${total} kartu`}
                {favorite ? " · Favorit" : ""}
                {kind ? ` · ${CARD_KIND_LABEL[kind]}` : ""}
                {level ? ` · N${level}` : ""}
                {query ? ` · "${query}"` : ""}
              </p>
            </div>
            <NativeSelect
              value={favorite ? "favorite" : "all"}
              onChange={(e) => setFavorite(e.target.value === "favorite")}
              aria-label="Sumber kartu"
              className="bg-card w-40"
            >
              <option value="all">Semua sumber</option>
              <option value="favorite">Favorit (dari soal)</option>
            </NativeSelect>
            <NativeSelect
              value={kind}
              onChange={(e) => setKind(e.target.value as "" | CardKind)}
              aria-label="Jenis kartu"
              className="bg-card w-36"
            >
              <option value="">Semua jenis</option>
              <option value="vocabulary">Kosakata</option>
              <option value="kanji">Kanji</option>
            </NativeSelect>
            <Button variant="outline" className="bg-card" onClick={() => setDraft({ ...EMPTY })}>
              <BookmarkPlus /> Tambah
            </Button>
            <Button onClick={() => setReviewing("all")} disabled={toReview === 0} data-testid="start-review">
              <Layers /> Hafalkan ({toReview})
            </Button>
          </div>

          {items === null ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-28 rounded-2xl" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <p className="text-muted-foreground py-8 text-center text-sm">
              {query || kind || level || favorite ? (
                "Tidak ada kartu yang cocok."
              ) : (
                <>
                  Belum ada kartu. Buka soal di{" "}
                  <Link href="/questions" className="underline">
                    Question Bank
                  </Link>
                  , tekan &quot;Jelaskan dengan AI&quot;, lalu tekan &quot;Simpan semua&quot; di bagian kosakata dan kanji.
                </>
              )}
            </p>
          ) : (
            <>
              <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="card-list">
                {items.map((c) => (
                  <li key={c.id} className="flex items-start gap-3 rounded-2xl border bg-white/75 p-3.5 dark:bg-white/5">
                    <div className="w-20 shrink-0 text-center" lang="ja">
                      {c.kind === "kanji" ? (
                        <Link href={`/cards/kanji/${encodeURIComponent(c.term)}`} className="font-serif-jp text-4xl hover:text-[#bd252d]">
                          {c.term}
                        </Link>
                      ) : (
                        <Link href={`/cards/word/${c.id}`} className="hover:text-[#bd252d]">
                          <ruby className="font-jp text-lg font-semibold">
                            {c.term}
                            <rt>{c.reading}</rt>
                          </ruby>
                        </Link>
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1 text-sm">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="secondary">{CARD_KIND_LABEL[c.kind]}</Badge>
                        {c.jlpt_level && (
                          <Badge
                            variant="outline"
                            className="border-[#f1c4bd] text-[#bd252d] dark:text-[#ffb3b9]"
                            title={c.jlpt_level_estimated ? "Level perkiraan, bukan daftar resmi JLPT" : undefined}
                          >
                            N{c.jlpt_level}
                          </Badge>
                        )}
                        <OriginBadge origin={c.origin} />
                      </div>
                      <p className="break-words">
                        {c.meaning_id ||
                          (typeof c.details.meaning_en === "string" && c.details.meaning_en ? (
                            <span title="Arti Inggris dari kamus. Arti Indonesia belum diisi.">{c.details.meaning_en}</span>
                          ) : (
                            <span className="text-muted-foreground">Arti belum diisi</span>
                          ))}
                      </p>
                      <CardDetails card={c} />
                      {c.note && <p className="text-xs italic">Catatan: {c.note}</p>}
                      <div className="text-muted-foreground flex flex-wrap gap-x-3 text-xs">
                        {c.srs?.due_at && (
                          <span>
                            Review{" "}
                            {new Date(c.srs.due_at).toLocaleDateString("id-ID", { day: "numeric", month: "short" })}
                          </span>
                        )}
                        {c.source_question_id && (
                          <Link href={`/questions/${c.source_question_id}`} className="underline">
                            Lihat soal asal
                          </Link>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col gap-0.5">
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
                <div className="mt-4 text-center">
                  <Button variant="outline" className="bg-card" onClick={() => void load(true, items.length)}>
                    Muat lagi
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
      </div>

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
