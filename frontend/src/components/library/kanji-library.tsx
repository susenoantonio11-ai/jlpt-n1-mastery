"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { BookmarkPlus, Languages, Search } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { cardSchema } from "@/lib/card-schemas";
import { kanjiDetailSchema, kanjiListSchema, type KanjiDetail, type KanjiEntry } from "@/lib/library-schemas";
import { cn } from "@/lib/utils";
import { OriginTag, QuestionLinks } from "./library-bits";

const PAGE = 240;

export function KanjiLibrary() {
  const [items, setItems] = useState<KanjiEntry[] | null>(null);
  const [total, setTotal] = useState(0);
  const [withInfo, setWithInfo] = useState(0);
  const [q, setQ] = useState("");
  const [onlyInfo, setOnlyInfo] = useState(false);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<KanjiDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE) });
      if (q.trim()) p.set("q", q.trim());
      if (onlyInfo) p.set("with_info", "true");
      api(`/library/kanji?${p}`, kanjiListSchema)
        .then((r) => {
          setItems(r.items);
          setTotal(r.total);
          setWithInfo(r.with_info);
          setError(null);
        })
        .catch((e) => setError(e instanceof Error ? e.message : "Gagal memuat"));
    }, 250);
    return () => clearTimeout(t);
  }, [q, onlyInfo, page]);

  async function show(ch: string) {
    try {
      setOpen(await api(`/library/kanji/${encodeURIComponent(ch)}`, kanjiDetailSchema));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal memuat");
    }
  }

  async function save(k: KanjiDetail) {
    if (!k.meaning_id) return;
    try {
      const c = await api("/cards", cardSchema, {
        method: "POST",
        body: {
          kind: "kanji",
          term: k.character,
          reading: [...k.onyomi, ...k.kunyomi].slice(0, 6).join("、"),
          meaning_id: k.meaning_id,
          details: { onyomi: k.onyomi, kunyomi: k.kunyomi, words: k.words },
          from_ai: k.origin !== "user",
        },
      });
      setOpen({ ...k, card_id: c.id });
      setItems((xs) => xs?.map((x) => (x.character === k.character ? { ...x, card_id: c.id } : x)) ?? xs);
      toast.success(`${k.character} disimpan ke kartu hafalan`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menyimpan");
    }
  }

  return (
    <>
      <PageHeader
        title="Kanji Library"
        description="Kanji yang muncul di soal-soal kamu, diurutkan dari yang paling sering. Klik kanji untuk melihat bacaan, kosakata, dan soalnya."
        actions={
          <Button variant="outline" asChild>
            <Link href="/cards">
              <Languages /> Kartu hafalan
            </Link>
          </Button>
        }
      />
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(0);
            }}
            placeholder="Cari kanji, bacaan, atau arti"
            className="pl-9"
            aria-label="Cari kanji"
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={onlyInfo}
            onChange={(e) => {
              setOnlyInfo(e.target.checked);
              setPage(0);
            }}
          />
          Hanya yang sudah ada artinya
        </label>
      </div>
      <p className="text-muted-foreground mb-3 text-xs">
        {total} kanji, {withInfo} sudah punya arti dan bacaan (dari pembahasan AI atau kartu kamu). Kanji tanpa info akan
        terisi setelah kamu membuat pembahasan AI di soal yang memuatnya. Kotak abu-abu berarti belum ada info.
      </p>
      {error && <p className="text-destructive mb-3 text-sm">{error}</p>}
      {items === null ? (
        <Skeleton className="h-64 w-full" />
      ) : items.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Languages />
            </EmptyMedia>
            <EmptyTitle>Belum ada kanji</EmptyTitle>
            <EmptyDescription>Kanji terkumpul otomatis dari teks soal di Question Bank.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2" data-testid="kanji-grid">
            {items.map((k) => (
              <li key={k.character}>
                <button
                  type="button"
                  onClick={() => void show(k.character)}
                  title={k.meaning_id ?? "Belum ada info"}
                  className={cn(
                    "hover:border-primary flex w-full flex-col items-center rounded-md border p-2 transition-colors",
                    !k.meaning_id && "bg-muted/60",
                    k.card_id && "border-emerald-500/60",
                  )}
                >
                  <span lang="ja" className="text-3xl leading-tight">
                    {k.character}
                  </span>
                  <span className="text-muted-foreground w-full truncate text-center text-[11px]">
                    {k.meaning_id ?? "-"}
                  </span>
                  <span className="text-muted-foreground text-[10px]">{k.question_count} soal</span>
                </button>
              </li>
            ))}
          </ul>
          {total > PAGE && (
            <div className="mt-3 flex justify-end gap-2">
              <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                Sebelumnya
              </Button>
              <Button size="sm" variant="outline" disabled={(page + 1) * PAGE >= total} onClick={() => setPage((p) => p + 1)}>
                Berikutnya
              </Button>
            </div>
          )}
        </>
      )}

      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          {open && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-3">
                  <span lang="ja" className="text-5xl">
                    {open.character}
                  </span>
                  <span className="text-base font-normal">{open.meaning_id ?? "Belum ada arti"}</span>
                </DialogTitle>
                <DialogDescription asChild>
                  <div className="space-y-1 text-sm" lang="ja">
                    {open.onyomi.length > 0 && <p>音読み：{open.onyomi.join("、")}</p>}
                    {open.kunyomi.length > 0 && <p>訓読み：{open.kunyomi.join("、")}</p>}
                  </div>
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <OriginTag origin={open.origin} />
                  {open.card_id ? (
                    <Badge variant="secondary">Sudah jadi kartu</Badge>
                  ) : (
                    <Button size="sm" disabled={!open.meaning_id} onClick={() => void save(open)}>
                      <BookmarkPlus /> Simpan ke kartu
                    </Button>
                  )}
                </div>
                {open.words.length > 0 && (
                  <p className="text-sm" lang="ja">
                    <span className="font-medium">Kata di soal：</span>
                    {open.words.join("、")}
                  </p>
                )}
                {open.vocabulary.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-sm font-medium">Kosakata dengan kanji ini</p>
                    <ul className="flex flex-wrap gap-1">
                      {open.vocabulary.map((v) => (
                        <li key={v.word}>
                          <Badge variant="outline" lang="ja" title={v.meaning_id}>
                            {v.word}
                            {v.reading ? `（${v.reading}）` : ""}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="space-y-1">
                  <p className="text-sm font-medium">Muncul di soal ({open.question_count})</p>
                  <QuestionLinks items={open.questions} />
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
