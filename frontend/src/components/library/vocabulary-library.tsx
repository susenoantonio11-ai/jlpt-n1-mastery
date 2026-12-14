"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { BookmarkCheck, BookmarkPlus, Headphones, Languages, Search } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { cardSchema } from "@/lib/card-schemas";
import { vocabDetailSchema, vocabListSchema, type VocabDetail, type VocabEntry } from "@/lib/library-schemas";
import { CollectZone } from "@/components/collect/collect-provider";
import { CollectionPanel, RecentCollected } from "@/components/collect/collection-panel";
import { COLLECT_SAVED_EVENT, POS_OPTIONS, STATUS_LABEL } from "@/lib/collect-schemas";
import { OriginTag, QuestionLinks } from "./library-bits";
import { tNow, useI18n } from "@/lib/i18n/auth-i18n";

const PAGE = 60;

export function VocabularyLibrary({ embedded = false }: { embedded?: boolean }) {
  const { t: tx } = useI18n();
  const [items, setItems] = useState<VocabEntry[] | null>(null);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState("");
  const [saved, setSaved] = useState("");
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<VocabDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [pos, setPos] = useState("");
  const [jlpt, setJlpt] = useState("");
  const [sort, setSort] = useState("frequent");
  const [reload, setReload] = useState(0);
  const params = useSearchParams();
  const wordParam = params.get("word");

  // entri baru dari toolbar koleksi langsung muncul tanpa refresh halaman
  useEffect(() => {
    const on = () => setReload((n) => n + 1);
    window.addEventListener(COLLECT_SAVED_EVENT, on);
    return () => window.removeEventListener(COLLECT_SAVED_EVENT, on);
  }, []);

  useEffect(() => {
    if (wordParam) void show(wordParam);
  }, [wordParam]);

  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams({ limit: String(PAGE), offset: String(page * PAGE) });
      if (q.trim()) p.set("q", q.trim());
      if (saved) p.set("saved", saved);
      if (status) p.set("status", status);
      if (pos) p.set("pos", pos);
      if (jlpt) p.set("jlpt", jlpt);
      if (sort !== "frequent") p.set("sort", sort);
      api(`/library/vocabulary?${p}`, vocabListSchema)
        .then((r) => {
          setItems(r.items);
          setTotal(r.total);
          setError(null);
        })
        .catch((e) => setError(e instanceof Error ? e.message : tNow("kd.gagal_memuat")));
    }, 250);
    return () => clearTimeout(t);
  }, [q, saved, page, status, pos, jlpt, sort, reload]);

  async function show(word: string) {
    try {
      setOpen(await api(`/library/vocabulary/detail?word=${encodeURIComponent(word)}`, vocabDetailSchema));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tNow("kd.gagal_memuat"));
    }
  }

  async function save(v: VocabEntry) {
    try {
      const c = await api("/cards", cardSchema, {
        method: "POST",
        body: {
          kind: "vocabulary",
          term: v.word,
          reading: v.reading,
          meaning_id: v.meaning_id || "-",
          note: v.note_id,
          from_ai: v.origin !== "user",
        },
      });
      const mark = (x: VocabEntry) => (x.word === v.word ? { ...x, card_id: c.id } : x);
      setItems((xs) => xs?.map(mark) ?? xs);
      setOpen((o) => (o ? { ...o, ...mark(o) } : o));
      toast.success(tx("kd.word_disimpan_ke_kartu_hafalan", { word: v.word }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("kd.gagal_menyimpan"));
    }
  }

  return (
    <>
      {!embedded && (
      <PageHeader
        title={tx("kd.kosakata_library")}
        description={tx("kd.semua_kosakata_yang_muncul_di")}
        actions={
          <Button variant="outline" asChild>
            <Link href="/cards">
              <Languages /> {tx("kd.kartu_hafalan")}
            </Link>
          </Button>
        }
      />
      )}
      {!embedded && <RecentCollected kind="vocabulary" />}
      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(0);
            }}
            placeholder={tx("kd.cari_kata_bacaan_atau_arti")}
            className="pl-9"
            aria-label={tx("kd.cari_kosakata")}
          />
        </div>
        <NativeSelect
          value={saved}
          onChange={(e) => {
            setSaved(e.target.value);
            setPage(0);
          }}
          className="sm:w-52"
          aria-label={tx("kd.status_kartu")}
        >
          <option value="">{tx("kd.semua_kosakata")}</option>
          <option value="false">{tx("kd.belum_jadi_kartu")}</option>
          <option value="true">{tx("kd.sudah_jadi_kartu")}</option>
        </NativeSelect>
      </div>
      <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <NativeSelect value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }} aria-label={tx("kd.status_belajar")} data-testid="vocab-status-filter">
          <option value="">{tx("kd.semua_status")}</option>
          {Object.entries(STATUS_LABEL).map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </NativeSelect>
        <NativeSelect value={pos} onChange={(e) => { setPos(e.target.value); setPage(0); }} aria-label={tx("kd.kelas_kata")}>
          <option value="">{tx("kd.semua_kelas_kata")}</option>
          <option value="verb">{tx("kd.semua_verba")}</option>
          <option value="adjective">{tx("kd.semua_adjektiva")}</option>
          {POS_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </NativeSelect>
        <NativeSelect value={jlpt} onChange={(e) => { setJlpt(e.target.value); setPage(0); }} aria-label={tx("kd.level_jlpt")}>
          <option value="">{tx("kd.semua_level")}</option>
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n}>N{n} {tx("kd.perkiraan")}</option>
          ))}
        </NativeSelect>
        <NativeSelect value={sort} onChange={(e) => { setSort(e.target.value); setPage(0); }} aria-label={tx("kd.urutan")}>
          <option value="frequent">{tx("kd.paling_sering_muncul")}</option>
          <option value="recent">{tx("kd.baru_dikoleksi")}</option>
        </NativeSelect>
      </div>
      <p className="text-muted-foreground mb-3 text-xs">
        {tx("kd.isi_dari_ai_pembahasan_soal")}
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
            <EmptyTitle>{tx("kd.belum_ada_kosakata")}</EmptyTitle>
            <EmptyDescription>
              {tx("kd.kosakata_terkumpul_otomatis_setelah_kamu")}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <ul className="divide-y rounded-md border" data-testid="vocab-list">
            {items.map((v) => (
              <li key={v.word} className="flex items-center gap-3 p-3">
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => void show(v.word)}>
                  <span className="flex flex-wrap items-baseline gap-2">
                    <span lang="ja" className="text-lg font-medium">
                      {v.word}
                    </span>
                    {v.reading && (
                      <span lang="ja" className="text-muted-foreground text-sm">
                        {v.reading}
                      </span>
                    )}
                  </span>
                  <span className="block truncate text-sm">{v.meaning_id || tx("kd.arti_belum_ada")}</span>
                </button>
                {v.status && (
                  <Badge variant="outline" className="hidden shrink-0 sm:inline-flex">
                    {STATUS_LABEL[v.status] ?? v.status}
                  </Badge>
                )}
                <span className="text-muted-foreground hidden shrink-0 text-xs sm:block">
                  {v.jlpt ? `N${v.jlpt} · ` : ""}
                  {v.question_count} {tx("kd.soal")}
                  {v.audio_count ? tx("kd.audio_count_audio", { audio_count: v.audio_count }) : ""}
                </span>
                <OriginTag origin={v.origin} />
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={!!v.card_id}
                  aria-label={v.card_id ? tx("kd.word_sudah_jadi_kartu", { word: v.word }) : tx("kd.simpan_word_ke_kartu", { word: v.word })}
                  onClick={() => void save(v)}
                >
                  {v.card_id ? <BookmarkCheck className="text-primary" /> : <BookmarkPlus />}
                </Button>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex items-center justify-between text-sm">
            <span className="text-muted-foreground">{total} kosakata</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                {tx("kd.sebelumnya")}
              </Button>
              <Button size="sm" variant="outline" disabled={(page + 1) * PAGE >= total} onClick={() => setPage((p) => p + 1)}>
                {tx("kd.berikutnya")}
              </Button>
            </div>
          </div>
        </>
      )}

      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          {open && (
            <>
              <DialogHeader>
                <DialogTitle lang="ja" className="text-2xl">
                  {open.word} <span className="text-muted-foreground text-base">{open.reading}</span>
                </DialogTitle>
                <DialogDescription>{open.meaning_id || tx("kd.arti_belum_ada")}</DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <OriginTag origin={open.origin} />
                  {open.card_id ? (
                    <Badge variant="secondary">{tx("kd.sudah_jadi_kartu")}</Badge>
                  ) : (
                    <Button size="sm" onClick={() => void save(open)}>
                      <BookmarkPlus /> {tx("kd.simpan_ke_kartu")}
                    </Button>
                  )}
                </div>
                {(open.meanings_en.length > 0 || open.pos_label) && (
                  <p className="text-muted-foreground text-sm">
                    {open.pos_label}
                    {open.pos_label && open.meanings_en.length > 0 && " · "}
                    {open.meanings_en.slice(0, 3).join(" / ")}
                    {open.jlpt ? tx("kd.jlpt_n_jlpt_perkiraan", { jlpt: open.jlpt }) : ""}
                  </p>
                )}
                {open.note_id && <p className="text-sm">{open.note_id}</p>}
                {open.collection && (
                  <CollectZone source={{ module: "library", label: "Master Kotoba" }}>
                    <CollectionPanel key={open.collection.card.id} collection={open.collection} onChange={() => setReload((n) => n + 1)} />
                  </CollectZone>
                )}
                <div className="space-y-1">
                  <p className="text-sm font-medium">{tx("kd.muncul_di_soal")}{open.question_count})</p>
                  <QuestionLinks items={open.questions} />
                </div>
                {open.audios.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-sm font-medium">{tx("kd.muncul_di_audio")}</p>
                    <ul className="space-y-1 text-sm">
                      {open.audios.map((a) => (
                        <li key={a.id} className="flex items-center gap-2">
                          <Headphones className="size-4 text-sky-600" /> {a.title}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
