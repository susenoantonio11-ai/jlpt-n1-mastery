"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BookOpenText, Search } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { grammarDetailSchema, grammarSchema, type Grammar, type GrammarDetail } from "@/lib/ai-schemas";
import { z } from "zod";

const REL_LABEL: Record<string, string> = { similar: "Mirip", confusable: "Sering tertukar", contrast: "Kebalikan", variant: "Varian" };

export function GrammarLibrary() {
  const [items, setItems] = useState<Grammar[] | null>(null);
  const [q, setQ] = useState("");
  const [level, setLevel] = useState("");
  const [open, setOpen] = useState<GrammarDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams();
      if (q.trim()) p.set("q", q.trim());
      if (level) p.set("level", level);
      api(`/grammar?${p}`, z.array(grammarSchema))
        .then((r) => {
          setItems(r);
          setError(null);
        })
        .catch((e) => setError(e instanceof Error ? e.message : "Gagal memuat"));
    }, 300);
    return () => clearTimeout(t);
  }, [q, level]);

  async function show(id: string) {
    try {
      setOpen(await api(`/grammar/${id}`, grammarDetailSchema));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat");
    }
  }

  return (
    <>
      <PageHeader title="Grammar Library" description="Pola grammar beserta arti, bentuk sambung, nuansa, contoh, dan soal latihannya." />
      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari pola, bacaan, atau arti" className="pl-9" aria-label="Cari grammar" />
        </div>
        <NativeSelect value={level} onChange={(e) => setLevel(e.target.value)} className="sm:w-40" aria-label="Level JLPT">
          <option value="">Semua level</option>
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n}>
              N{n}
            </option>
          ))}
        </NativeSelect>
      </div>
      {error && <p className="text-destructive mb-3 text-sm">{error}</p>}
      {items === null ? (
        <Skeleton className="h-64 w-full" />
      ) : items.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BookOpenText />
            </EmptyMedia>
            <EmptyTitle>Tidak ada pola yang cocok</EmptyTitle>
            <EmptyDescription>Coba kata kunci lain.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((g) => (
            <button key={g.id} type="button" onClick={() => void show(g.id)} className="text-left">
              <Card className="hover:border-primary/50 h-full transition-colors">
                <CardContent className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-lg font-medium" lang="ja">
                      {g.pattern}
                    </span>
                    <Badge variant="secondary">N{g.jlpt_level}</Badge>
                  </div>
                  <p className="text-muted-foreground text-xs" lang="ja">
                    {g.reading}
                  </p>
                  <p className="text-sm">{g.meaning_id}</p>
                  <p className="text-muted-foreground text-xs">{g.question_count} soal latihan</p>
                </CardContent>
              </Card>
            </button>
          ))}
        </div>
      )}

      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          {open && (
            <>
              <DialogHeader>
                <DialogTitle lang="ja" className="text-2xl">
                  {open.pattern}
                </DialogTitle>
                <DialogDescription>
                  <span lang="ja">{open.reading}</span> · N{open.jlpt_level} · {open.meaning_id}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3 text-sm">
                <Info title="Bentuk sambung (接続)" body={open.formation} ja />
                <Info title="Cara pakai" body={open.usage_notes} />
                <Info title="Nuansa" body={open.nuance} />
                <Info title="Tingkat formalitas" body={open.formality} />
                <Info title="Kesalahan umum" body={open.common_mistakes} />
                {open.examples.length > 0 && (
                  <div>
                    <h4 className="mb-1 font-medium">Contoh</h4>
                    <ul className="space-y-2">
                      {open.examples.map((ex, i) => (
                        <li key={i} className="rounded-md border p-2">
                          <p lang="ja">{String(ex.ja ?? "")}</p>
                          {ex.reading ? (
                            <p className="text-muted-foreground text-xs" lang="ja">
                              {String(ex.reading)}
                            </p>
                          ) : null}
                          <p className="text-muted-foreground">{String(ex.id ?? "")}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {open.related.length > 0 && (
                  <div>
                    <h4 className="mb-1 font-medium">Pola terkait</h4>
                    <ul className="space-y-1">
                      {open.related.map((r) => (
                        <li key={r.id}>
                          <Badge variant="outline">{REL_LABEL[r.relation_type] ?? r.relation_type}</Badge>{" "}
                          <button type="button" className="underline" lang="ja" onClick={() => void show(r.id)}>
                            {r.pattern}
                          </button>{" "}
                          {r.note_id ?? r.meaning_id}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <p className="text-muted-foreground text-xs">
                  Status konten: {open.verification_status === "verified" ? "terverifikasi" : "belum diverifikasi ahli"}
                </p>
                <Button asChild size="sm" disabled={open.question_count === 0}>
                  <Link href={`/questions?grammar_id=${open.id}`}>Lihat {open.question_count} soal latihan</Link>
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Info({ title, body, ja = false }: { title: string; body: string | null; ja?: boolean }) {
  if (!body) return null;
  return (
    <div>
      <h4 className="font-medium">{title}</h4>
      <p className="whitespace-pre-wrap" lang={ja ? "ja" : undefined}>
        {body}
      </p>
    </div>
  );
}
