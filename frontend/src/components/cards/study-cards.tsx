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
import { tNow, useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";
import { learnerQuestionPath } from "@/lib/question-links";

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
  const { t: tx } = useI18n();
  if (origin !== "ai_generated") return null;
  return (
    <Badge
      variant="outline"
      className="border-violet-300 text-violet-700 dark:text-violet-300"
      title={tx("cards.dibuat_ai_dari_pembahasan_soal")}
    >
      {tx("cards.dari_ai_perlu_dicek")}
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
  const { t: tx } = useI18n();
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
        toast.error(e instanceof Error ? e.message : tNow("cards.gagal_memuat_kartu"));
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
        toast.success(tx("cards.kartu_diperbarui_dan_ditandai_sudah"));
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
        toast.success(tx("cards.kartu_disimpan"));
      }
      setDraft(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("cards.gagal_menyimpan"));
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
      toast.error(e instanceof Error ? e.message : tx("cards.gagal"));
    }
  }

  async function remove(c: StudyCard) {
    if (
      !window.confirm(
        tx("cards.hapus_kartu_term_riwayat_hafalannya", { term: c.term }),
      )
    )
      return;
    try {
      await api(`/cards/${c.id}`, null, { method: "DELETE" });
      toast.success(tx("cards.kartu_dihapus"));
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("cards.gagal_menghapus"));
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
              <span className="sr-only">{tx("cards.cari_kata_bacaan_arti_atau")}</span>
              <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={tx("cards.cari_kata_bacaan_arti_atau2")}
                className="bg-card h-11 rounded-full pl-10 shadow-sm"
                data-testid="vk-search"
              />
            </label>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" className="bg-card size-11 rounded-xl" aria-label={tx("cards.filter_dan_aksi")}>
                  <SlidersHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuLabel>{tx("cards.jenis_kartu")}</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={kind} onValueChange={(v) => setKind(v as "" | CardKind)}>
                  <DropdownMenuRadioItem value="">{tx("cards.semua_jenis")}</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="vocabulary">{tx("cards.kosakata")}</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="kanji">{tx("cards.kanji")}</DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setDraft({ ...EMPTY })}>
                  <BookmarkPlus /> {tx("cards.tambah_kartu")}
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
          onFlashcard={() => (toReview ? setReviewing("all") : toast.message(tx("cards.belum_ada_kartu_untuk_dihafal")))}
          onSpaced={() =>
            stats?.due_now ? setReviewing("due") : toast.message(tx("cards.belum_ada_kartu_yang_jatuh"))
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
              <h2 className="text-lg font-bold text-[#a3172a] dark:text-[#ffb3b9]">{tx("cards.koleksi_saya")}</h2>
              <p className="text-muted-foreground text-xs sm:text-sm">
                {items === null ? tx("cards.memuat") : tx("cards.total_kartu", { total })}
                {favorite ? tx("cards.favorit") : ""}
                {kind ? ` · ${tx(`cards.kind.${kind}` as I18nKey)}` : ""}
                {level ? ` · N${level}` : ""}
                {query ? ` · "${query}"` : ""}
              </p>
            </div>
            <NativeSelect
              value={favorite ? "favorite" : "all"}
              onChange={(e) => setFavorite(e.target.value === "favorite")}
              aria-label={tx("cards.sumber_kartu")}
              className="bg-card w-40"
            >
              <option value="all">{tx("cards.semua_sumber")}</option>
              <option value="favorite">{tx("cards.favorit_dari_soal")}</option>
            </NativeSelect>
            <NativeSelect
              value={kind}
              onChange={(e) => setKind(e.target.value as "" | CardKind)}
              aria-label={tx("cards.jenis_kartu")}
              className="bg-card w-36"
            >
              <option value="">{tx("cards.semua_jenis")}</option>
              <option value="vocabulary">{tx("cards.kosakata")}</option>
              <option value="kanji">{tx("cards.kanji")}</option>
            </NativeSelect>
            <Button variant="outline" className="bg-card" onClick={() => setDraft({ ...EMPTY })}>
              <BookmarkPlus /> {tx("cards.tambah")}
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
                tx("cards.tidak_ada_kartu_yang_cocok")
              ) : (
                <>
                  {tx("cards.belum_ada_kartu_buka_soal")}{" "}
                  <Link href="/practice" className="underline">
                    Learning Center
                  </Link>
                  {tx("cards3.tekan_jelaskan_dengan_ai_lalu")}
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
                            title={c.jlpt_level_estimated ? tx("cards.level_perkiraan_bukan_daftar_resmi") : undefined}
                          >
                            N{c.jlpt_level}
                          </Badge>
                        )}
                        <OriginBadge origin={c.origin} />
                      </div>
                      <p className="break-words">
                        {c.meaning_id ||
                          (typeof c.details.meaning_en === "string" && c.details.meaning_en ? (
                            <span title={tx("cards.arti_inggris_dari_kamus_arti")}>{c.details.meaning_en}</span>
                          ) : (
                            <span className="text-muted-foreground">{tx("cards.arti_belum_diisi")}</span>
                          ))}
                      </p>
                      <CardDetails card={c} />
                      {c.note && <p className="text-xs italic">{tx("cards.catatan")} {c.note}</p>}
                      <div className="text-muted-foreground flex flex-wrap gap-x-3 text-xs">
                        {c.srs?.due_at && (
                          <span>
                            {tx("cards.review")}{" "}
                            {new Date(c.srs.due_at).toLocaleDateString("id-ID", { day: "numeric", month: "short" })}
                          </span>
                        )}
                        {c.source_question_id && (
                          <Link href={learnerQuestionPath(c.source_question_id)} className="underline">
                            {tx("cards.lihat_soal_asal")}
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
                          aria-label={tx("cards.tandai_term_sudah_dicek", { term: c.term })}
                          title={tx("cards.tandai_sudah_dicek")}
                        >
                          <CheckCircle2 />
                        </Button>
                      )}
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-8"
                        aria-label={tx("cards.ubah_term", { term: c.term })}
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
                        aria-label={tx("cards.hapus_term", { term: c.term })}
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
                    {tx("cards.muat_lagi")}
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
              {draft?.id ? tx("cards.ubah_kartu_term", { term: draft.term }) : tx("cards.tambah_kartu")}
            </DialogTitle>
            <DialogDescription>
              {draft?.id
                ? tx("cards.menyimpan_perubahan_juga_menandai_kartu")
                : tx("cards.kartu_yang_kamu_ketik_sendiri")}
            </DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="space-y-3">
              {!draft.id && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="card-kind">{tx("cards.jenis")}</Label>
                    <NativeSelect
                      id="card-kind"
                      value={draft.kind}
                      onChange={(e) =>
                        setDraft({ ...draft, kind: e.target.value as CardKind })
                      }
                    >
                      <option value="vocabulary">{tx("cards.kosakata")}</option>
                      <option value="kanji">{tx("cards.kanji")}</option>
                    </NativeSelect>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="card-term">
                      {draft.kind === "kanji" ? tx("cards.kanji") : tx("cards.kata")}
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
                <Label htmlFor="card-reading">{tx("cards.bacaan")}</Label>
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
                <Label htmlFor="card-meaning">{tx("cards.arti")}</Label>
                <Input
                  id="card-meaning"
                  value={draft.meaning_id}
                  onChange={(e) =>
                    setDraft({ ...draft, meaning_id: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="card-note">{tx("cards.catatan_opsional")}</Label>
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
              {tx("cards.batal")}
            </Button>
            <Button
              onClick={() => void submit()}
              disabled={
                busy || !draft?.term.trim() || !draft?.meaning_id.trim()
              }
            >
              {busy && <Loader2 className="animate-spin" />} {tx("cards.simpan")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
