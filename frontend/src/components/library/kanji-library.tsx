"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, FileText, Languages, Layers, Search } from "lucide-react";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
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

const PAGE_SIZES = [30, 60, 120, 240];

/** Gerbang torii kecil (SVG orisinal) untuk judul halaman. */
function ToriiIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden className={className} fill="currentColor">
      <path d="M3 9.5c7 1.6 14 2.3 21 2.3s14-.7 21-2.3v4.3c-1.4.4-2.9.7-4.4 1H7.4c-1.5-.3-3-.6-4.4-1z" />
      <rect x="7" y="19" width="34" height="3.4" rx="1" />
      <rect x="11" y="13.5" width="4" height="31" rx="1" />
      <rect x="33" y="13.5" width="4" height="31" rx="1" />
      <rect x="22" y="14.5" width="4" height="5" />
    </svg>
  );
}

/** Nomor halaman ringkas: 1 … 4 5 6 … 40 */
function pageList(current: number, last: number): (number | "gap")[] {
  const set = new Set([0, last, current - 1, current, current + 1].filter((n) => n >= 0 && n <= last));
  if (current <= 2) [1, 2, 3].forEach((n) => n <= last && set.add(n));
  if (current >= last - 2) [last - 1, last - 2, last - 3].forEach((n) => n >= 0 && set.add(n));
  const nums = [...set].sort((a, b) => a - b);
  const out: (number | "gap")[] = [];
  nums.forEach((n, i) => {
    if (i && n - nums[i - 1] > 1) out.push("gap");
    out.push(n);
  });
  return out;
}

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
  // Bawaan 240 per halaman seperti sebelumnya, bisa diperkecil lewat pilihan "Tampilkan"
  const [pageSize, setPageSize] = useState(240);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const on = () => setReload((n) => n + 1);
    window.addEventListener(COLLECT_SAVED_EVENT, on);
    return () => window.removeEventListener(COLLECT_SAVED_EVENT, on);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams({ limit: String(pageSize), offset: String(page * pageSize) });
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
  }, [q, onlyInfo, page, status, sort, reload, pageSize]);

  const last = Math.max(0, Math.ceil(total / pageSize) - 1);

  return (
    <div className="manabi-glass manabi-winter">
      {/* Latar musim dingin + salju. Ganti tema cukup ubah prop theme ("sakura" | "momiji" | "winter"). */}
      <SceneBackdrop theme="winter" />
      {/* Ruang kosong di atas supaya pemandangan (Fuji, pagoda, jembatan) terlihat seperti mockup */}
      <div aria-hidden className="h-24 md:h-36 lg:h-[150px]" />
      <section className="bg-card rounded-[26px] border p-4 shadow-[0_18px_50px_rgb(37_51_74/0.12)] sm:p-6 lg:p-7">
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <ToriiIcon className="mt-0.5 size-10 shrink-0 text-[#C62835] dark:text-[#F08A98]" />
            <div>
              <h1 lang="ja" className="text-2xl font-bold tracking-tight text-[#C62835] sm:text-3xl dark:text-[#F08A98]">
                漢字ライブラリ
              </h1>
              <p className="text-muted-foreground mt-1 max-w-3xl text-sm">
                Kanji yang muncul di soal-soal kamu, diurutkan dari yang paling sering. Klik kanji untuk melihat bacaan, kosakata, dan soalnya.
              </p>
            </div>
          </div>
          <Button variant="outline" asChild className="border-primary/40 text-primary hover:text-primary shrink-0 rounded-xl bg-white/80 font-semibold dark:bg-white/5">
            <Link href="/cards">
              <Languages /> Kartu hafalan
            </Link>
          </Button>
        </div>
        <RecentCollected kind="kanji" />
        <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative flex-1 sm:basis-full lg:basis-0">
            <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
            <Input
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(0);
              }}
              placeholder="Cari kanji, kunyomi, onyomi, atau arti (Indonesia/Inggris)"
              className="h-10 rounded-xl pl-9"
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
          <NativeSelect value={sort} onChange={(e) => setSort(e.target.value)} className="sm:w-48" aria-label="Urutan">
            <option value="frequent">Paling sering muncul</option>
            <option value="recent">Baru dikoleksi</option>
          </NativeSelect>
        </div>
        <p className="text-muted-foreground mb-4 flex gap-2 text-xs">
          <Layers className="mt-px size-4 shrink-0" aria-hidden />
          <span>
            <b className="text-foreground">
              {total} kanji, {withInfo} sudah punya arti Indonesia.
            </b>{" "}
            Bacaan, arti Inggris, goresan, dan radikal tersedia untuk sekitar 3.100 kanji umum dari data terbuka KANJIDIC2. Kotak
            abu-abu berarti arti Indonesia belum ada (yang tampil arti Inggris). Pencarian bacaan juga menemukan kanji yang belum
            muncul di soal kamu.
          </span>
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
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(5.4rem,1fr))] gap-2 sm:grid-cols-[repeat(auto-fill,minmax(6.4rem,1fr))] sm:gap-3" data-testid="kanji-grid">
              {items.map((k) => (
                <li key={k.character}>
                  <Link
                    href={`/library/kanji/${encodeURIComponent(k.character)}`}
                    title={k.meaning_id ?? k.meaning_en ?? "Belum ada info"}
                    className={cn(
                      "hover:border-primary flex h-full w-full flex-col items-center gap-0.5 rounded-xl border bg-white/85 px-2 pt-2 pb-2.5 shadow-[0_4px_14px_rgb(37_51_74/0.06)] transition-colors dark:bg-white/5",
                      !k.meaning_id && "bg-muted/90 dark:bg-white/[0.03]",
                      k.card_id && "border-emerald-500/60",
                    )}
                  >
                    <span lang="ja" className="font-serif-jp text-[2.1rem] leading-tight font-semibold text-[#17263d] dark:text-white">
                      {k.character}
                    </span>
                    <span className="text-muted-foreground w-full truncate text-center text-[11px] italic">
                      {k.meaning_id ?? k.meaning_en ?? "-"}
                    </span>
                    <span className="text-muted-foreground flex items-center gap-1 text-[10px]">
                      <FileText className="size-3" aria-hidden /> {k.question_count} soal
                    </span>
                    {k.status && <span className="text-muted-foreground text-[10px]">{STATUS_LABEL[k.status] ?? k.status}</span>}
                    <span
                      className={cn(
                        "mt-1 w-full rounded-md py-0.5 text-center text-[11px] font-bold",
                        k.jlpt ? "bg-[#fbe3e6] text-[#C62835] dark:bg-[#C62835]/20 dark:text-[#F08A98]" : "bg-muted text-muted-foreground",
                      )}
                    >
                      {k.jlpt ? `N${k.jlpt}` : "–"}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="mt-5 flex flex-col items-center gap-3 text-sm md:flex-row md:justify-between">
              <label className="flex items-center gap-2">
                Tampilkan
                <NativeSelect
                  value={String(pageSize)}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPage(0);
                  }}
                  className="w-20"
                  aria-label="Kanji per halaman"
                  data-testid="kanji-page-size"
                >
                  {PAGE_SIZES.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </NativeSelect>
                kanji per halaman
              </label>
              {last > 0 && (
                <nav aria-label="Halaman kanji" className="flex flex-wrap items-center justify-center gap-1.5">
                  <Button size="icon-sm" variant="outline" className="rounded-lg bg-white/80 dark:bg-white/5" disabled={page === 0} onClick={() => setPage((p) => p - 1)} aria-label="Sebelumnya">
                    <ChevronLeft />
                  </Button>
                  {pageList(page, last).map((n, i) =>
                    n === "gap" ? (
                      <span key={`g${i}`} className="text-muted-foreground px-1">
                        …
                      </span>
                    ) : (
                      <Button
                        key={n}
                        size="sm"
                        variant={n === page ? "default" : "outline"}
                        className={cn("min-w-8 rounded-lg px-2", n !== page && "bg-white/80 dark:bg-white/5")}
                        aria-current={n === page ? "page" : undefined}
                        onClick={() => setPage(n)}
                      >
                        {n + 1}
                      </Button>
                    ),
                  )}
                  <Button size="icon-sm" variant="outline" className="rounded-lg bg-white/80 dark:bg-white/5" disabled={page >= last} onClick={() => setPage((p) => p + 1)} aria-label="Berikutnya">
                    <ChevronRight />
                  </Button>
                </nav>
              )}
              <span className="text-muted-foreground">
                Halaman {page + 1} dari {last + 1}
              </span>
            </div>
          </>
        )}

        {attribution && <p className="text-muted-foreground mt-4 text-[11px]">{attribution}</p>}
      </section>
    </div>
  );
}
