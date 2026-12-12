"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Languages, Search } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { kanjiListSchema, type KanjiEntry } from "@/lib/library-schemas";
import { cn } from "@/lib/utils";
import { RecentCollected } from "@/components/collect/collection-panel";
import { NativeSelect } from "@/components/ui/native-select";
import { COLLECT_SAVED_EVENT, STATUS_LABEL } from "@/lib/collect-schemas";

const PAGE = 240;

export function KanjiLibrary() {
  const [items, setItems] = useState<KanjiEntry[] | null>(null);
  const [total, setTotal] = useState(0);
  const [withInfo, setWithInfo] = useState(0);
  const [q, setQ] = useState("");
  const [onlyInfo, setOnlyInfo] = useState(false);
  const [page, setPage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [attribution, setAttribution] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState("frequent");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const on = () => setReload((n) => n + 1);
    window.addEventListener(COLLECT_SAVED_EVENT, on);
    return () => window.removeEventListener(COLLECT_SAVED_EVENT, on);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE) });
      if (q.trim()) p.set("q", q.trim());
      if (onlyInfo) p.set("with_info", "true");
      if (status) p.set("status", status);
      if (sort !== "frequent") p.set("sort", sort);
      api(`/library/kanji?${p}`, kanjiListSchema)
        .then((r) => {
          setItems(r.items);
          setTotal(r.total);
          setWithInfo(r.with_info);
          setAttribution(r.attribution);
          setError(null);
        })
        .catch((e) => setError(e instanceof Error ? e.message : "Gagal memuat"));
    }, 250);
    return () => clearTimeout(t);
  }, [q, onlyInfo, page, status, sort, reload]);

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
      <RecentCollected kind="kanji" />
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(0);
            }}
            placeholder="Cari kanji, kunyomi, onyomi, atau arti (Indonesia/Inggris)"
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
        <NativeSelect
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(0);
          }}
          className="sm:w-44"
          aria-label="Status belajar"
          data-testid="kanji-status-filter"
        >
          <option value="">Semua status</option>
          {Object.entries(STATUS_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect value={sort} onChange={(e) => setSort(e.target.value)} className="sm:w-44" aria-label="Urutan">
          <option value="frequent">Paling sering muncul</option>
          <option value="recent">Baru dikoleksi</option>
        </NativeSelect>
      </div>
      <p className="text-muted-foreground mb-3 text-xs">
        {total} kanji, {withInfo} sudah punya arti Indonesia. Bacaan, arti Inggris, goresan, dan radikal tersedia untuk
        sekitar 3.100 kanji umum dari data terbuka KANJIDIC2. Kotak abu-abu berarti arti Indonesia belum ada (yang tampil arti
        Inggris). Pencarian bacaan juga menemukan kanji yang belum muncul di soal kamu.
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
                <Link
                  href={`/library/kanji/${encodeURIComponent(k.character)}`}
                  title={k.meaning_id ?? k.meaning_en ?? "Belum ada info"}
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
                    {k.meaning_id ?? (k.meaning_en ? <i>{k.meaning_en}</i> : "-")}
                  </span>
                  <span className="text-muted-foreground text-[10px]">
                    {k.question_count} soal{k.jlpt ? ` · N${k.jlpt}` : ""}
                    {k.status ? ` · ${STATUS_LABEL[k.status] ?? k.status}` : ""}
                  </span>
                </Link>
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

      {attribution && <p className="text-muted-foreground mt-4 text-[11px]">{attribution}</p>}
    </>
  );
}
