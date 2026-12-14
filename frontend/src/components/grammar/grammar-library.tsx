"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, BarChart3, BookOpenText, CheckCircle2, FileUp, History, LayoutGrid, List, Plus, Search, SlidersHorizontal, Star } from "lucide-react";
import { z } from "zod";
import { BrushLine, VkOrnaments } from "@/components/cards/vk-dashboard";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import {
  facetsSchema,
  GRAMMAR_CHANGED_EVENT,
  grammarDetailSchema,
  grammarItemSchema,
  grammarStateSchema,
  LEVEL_TONE,
  LEVELS,
  STATUS_LABEL,
  type GrammarDetail,
  type GrammarFacets,
  type GrammarItem,
} from "@/lib/grammar-schemas";
import { cn } from "@/lib/utils";
import { GrammarDetailPanel } from "./grammar-detail";
import { GrammarFormDialog } from "./grammar-form";
import { GrammarImportUploader } from "./grammar-import";
import { useI18n } from "@/lib/i18n/auth-i18n";

const FILTER_KEYS = ["category", "status", "favorite", "recent", "source_document_id", "difficulty", "needs_review", "owned", "sort"] as const;

function LevelTabs({ facets, level, onPick }: { facets: GrammarFacets | null; level: number; onPick: (n: number) => void }) {
  const { t: tx } = useI18n();
  const by = new Map((facets?.levels ?? []).map((l) => [l.level, l]));
  return (
    <div className="mb-4 grid grid-cols-3 gap-2 sm:grid-cols-6" role="tablist" aria-label={tx("gr.level_jlpt")} data-testid="level-tabs">
      {[0, ...LEVELS].map((n) => {
        const s = by.get(n);
        const active = level === n;
        return (
          <button
            key={n}
            type="button"
            role="tab"
            aria-selected={active}
            data-active={active}
            data-testid={`level-tab-${n === 0 ? "all" : `n${n}`}`}
            onClick={() => onPick(n)}
            className={cn(
              "bg-card rounded-2xl border-2 border-transparent p-3 text-left shadow-xs transition-colors hover:border-[#f1d6cb]",
              n === 0 ? "data-[active=true]:border-[#bd252d]" : LEVEL_TONE[n].tab,
            )}
          >
            <div className="flex items-center gap-2">
              {n > 0 && <span className={cn("size-2.5 rounded-full", LEVEL_TONE[n].dot)} />}
              <span className="font-semibold">{n === 0 ? tx("gr.all_levels") : `N${n}`}</span>
              <span className="text-muted-foreground ml-auto text-sm" data-testid="level-total">
                {s?.total ?? "–"}
              </span>
            </div>
            <div className="bg-muted mt-2 h-1.5 overflow-hidden rounded-full">
              <div className={cn("h-full", n === 0 ? "vk-red" : LEVEL_TONE[n].dot)} style={{ width: `${s?.progress_pct ?? 0}%` }} />
            </div>
            <p className="text-muted-foreground mt-1 text-[11px]">
              {s?.mastered ?? 0} {tx("gr.dikuasai")} {s?.progress_pct ?? 0}%{s?.recent ? tx("gr.recent_baru", { recent: s.recent }) : ""}
            </p>
          </button>
        );
      })}
    </div>
  );
}

export function GrammarLibrary() {
  const { t: tx } = useI18n();
  const { t: tr, locale } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const level = Number(params.get("level") ?? 0);
  const selected = params.get("id");
  const [q, setQ] = useState(params.get("q") ?? "");
  const [items, setItems] = useState<GrammarItem[] | null>(null);
  const [facets, setFacets] = useState<GrammarFacets | null>(null);
  const [detail, setDetail] = useState<GrammarDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showFilter, setShowFilter] = useState(FILTER_KEYS.some((k) => params.get(k)));
  const [view, setView] = useState<"list" | "cards">("list");
  const [importOpen, setImportOpen] = useState(false);
  const [form, setForm] = useState<{ open: boolean; editing: GrammarDetail | null }>({ open: false, editing: null });
  const [tick, setTick] = useState(0);

  const setParam = useCallback(
    (patch: Record<string, string | null>) => {
      const p = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === "") p.delete(k);
        else p.set(k, v);
      }
      router.replace(`${pathname}?${p}`, { scroll: false });
    },
    [params, pathname, router],
  );

  // Daftar + ringkasan level (debounce untuk pencarian)
  const filterQs = FILTER_KEYS.map((k) => `${k}=${params.get(k) ?? ""}`).join("&");
  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams();
      if (level) p.set("level", String(level));
      if (q.trim()) p.set("q", q.trim());
      for (const k of FILTER_KEYS) {
        const v = params.get(k);
        if (v) p.set(k, v);
      }
      Promise.all([api(`/grammar?${p}`, z.array(grammarItemSchema)), api("/grammar/facets", facetsSchema)])
        .then(([it, f]) => {
          setItems(it);
          setFacets(f);
          setError(null);
        })
        .catch((e) => setError(e instanceof Error ? e.message : tx("gr.gagal_memuat")));
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- filterQs mewakili params filter
  }, [level, q, filterQs, tick]);

  // Muat ulang otomatis saat ada pola baru/berubah (import, tambah manual, status)
  useEffect(() => {
    const on = () => setTick((t) => t + 1);
    window.addEventListener(GRAMMAR_CHANGED_EVENT, on);
    return () => window.removeEventListener(GRAMMAR_CHANGED_EVENT, on);
  }, []);

  const openId = selected ?? (items && items[0]?.id) ?? null;
  useEffect(() => {
    if (!openId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- tidak ada pola untuk ditampilkan
      setDetail(null);
      return;
    }
    if (detail?.id === openId && !tick) return;
    api(`/grammar/${openId}`, grammarDetailSchema)
      .then((d) => {
        setDetail(d);
        if (selected) void api(`/grammar/${d.id}/state`, grammarStateSchema, { method: "PUT", body: { studied: true } }).catch(() => undefined);
      })
      .catch(() => setDetail(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- muat detail saat pilihan berubah
  }, [openId, tick]);

  async function toggleFav(g: GrammarItem) {
    try {
      const st = await api(`/grammar/${g.id}/state`, grammarStateSchema, { method: "PUT", body: { favorite: !g.state.favorite } });
      setItems((xs) => (xs ?? []).map((x) => (x.id === g.id ? { ...x, state: st } : x)));
      if (detail?.id === g.id) setDetail({ ...detail, state: st });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("gr.gagal"));
    }
  }

  const levelName = level ? `N${level}` : tx("gr.semua_level");
  const all = facets?.levels.find((l) => l.level === 0) ?? null;
  const pill =
    "h-11 border bg-white/90 px-5 font-semibold text-[#a3172a] shadow-sm hover:bg-white dark:bg-white/10 dark:text-[#ffb3b9]";
  const list = (
    <Card className="gap-0 py-0">
      <CardContent className="space-y-3 p-3">
        <div className="flex items-center gap-2">
          <h2 className="font-serif text-lg font-semibold text-[#2a1a22] dark:text-white">{tx("gr.daftar_grammar")} {level ? `N${level}` : ""}</h2>
          <span className="text-muted-foreground text-xs">{items?.length ?? 0} pola</span>
        </div>
        <div className="relative">
          <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setParam({ q: e.target.value || null });
            }}
            placeholder={tx("gr.cari_pola_hiragana_romaji_arti")}
            className="pl-9"
            aria-label={tx("gr.cari_grammar")}
            data-testid="grammar-search"
          />
        </div>
        {items === null ? (
          <Skeleton className="h-64 w-full" />
        ) : items.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BookOpenText />
              </EmptyMedia>
              <EmptyTitle>{tx("gr.belum_ada_pola_di")} {levelName}</EmptyTitle>
              <EmptyDescription>{tx("gr.tambah_manual_atau_import_dokumen")}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : view === "list" ? (
          <ul className="max-h-[70vh] space-y-1 overflow-y-auto pr-1" data-testid="grammar-list">
            {items.map((g) => (
              <li key={g.id}>
                <div
                  className={cn(
                    "flex items-center gap-2 rounded-2xl border border-l-4 bg-white/75 p-2 transition-colors hover:bg-white dark:bg-white/5 dark:hover:bg-white/10",
                    LEVEL_TONE[g.jlpt_level]?.card,
                    openId === g.id && "border-[#f1c9c4] bg-[#fdeceb] ring-1 ring-[#bd252d]/25 dark:bg-[#e0505b]/15",
                  )}
                >
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setParam({ id: g.id })} data-testid="grammar-item" data-level={g.jlpt_level}>
                    <span lang="ja" className="block truncate font-medium">
                      {g.pattern}
                    </span>
                    <span className="text-muted-foreground block truncate text-xs">
                      <span lang="ja">{g.reading}</span> · {g.meaning_id}
                    </span>
                  </button>
                  <div className="flex flex-col items-end gap-1">
                    <span className={cn("rounded px-1.5 text-[10px] font-bold", LEVEL_TONE[g.jlpt_level]?.badge)}>N{g.jlpt_level}</span>
                    {g.level_needs_review && <span className="text-[10px] text-amber-700">{tx("gr.cek_level")}</span>}
                  </div>
                  <Button size="icon" variant="ghost" className="size-7" aria-label={tx("gr.favorit2")} onClick={() => void toggleFav(g)}>
                    <Star className={cn("size-4", g.state.favorite && "fill-amber-400 text-amber-400")} />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );

  return (
    <div className="manabi-glass manabi-omatsuri manabi-hanabi relative">
      <SceneBackdrop theme="hanabi-river" />
      <VkOrnaments />
      {/* Hero gaya Kosakata & Kanji, tanpa kotak supaya pemandangan festival tetap terlihat */}
      <header className="mt-4 mb-6 flex flex-col gap-4 lg:mt-[clamp(1rem,4vw,3.5rem)] lg:max-w-[780px]">
        <div className="min-w-0">
          <div className="flex items-center gap-4">
            <span aria-hidden className="vk-red font-serif-jp grid size-16 shrink-0 place-items-center rounded-2xl text-3xl text-white sm:size-[76px] sm:text-4xl">
              文
            </span>
            <div className="min-w-0 [text-shadow:0_1px_3px_rgb(0_0_0/0.55),0_2px_14px_rgb(20_12_40/0.55)]">
              <h1 className="font-serif text-[26px] leading-tight font-semibold whitespace-nowrap text-white sm:text-[42px]">{tr("hero.grammar.title")}</h1>
              <p lang={locale === "ja" ? "en" : "ja"} data-testid="grammar-title-ja" className="flex items-center gap-3 text-[#ffd9de]">
                <span className="font-serif-jp text-lg tracking-[0.12em] whitespace-nowrap sm:text-xl">{tr("hero.grammar.sub")}</span>
                <BrushLine className="h-3 w-16 shrink-0 sm:w-32" />
              </p>
            </div>
          </div>
          <p className="mt-3 max-w-2xl text-sm font-medium text-white/95 [text-shadow:0_1px_3px_rgb(0_0_0/0.6),0_2px_12px_rgb(20_12_40/0.55)]">
            {tr("hero.grammar.desc")}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button className="vk-red h-11 border-transparent px-5 font-semibold" onClick={() => setForm({ open: true, editing: null })} data-testid="add-grammar">
            <Plus /> {tx("gr.tambah_grammar")}
          </Button>
          <Button variant="outline" className={pill} onClick={() => setImportOpen(true)} data-testid="import-grammar">
            <FileUp /> {tx("gr.import_dokumen")}
          </Button>
          <Button variant="outline" className={pill} asChild>
            <Link href="/grammar/import">
              <History /> {tx("gr.riwayat")}
            </Link>
          </Button>
          <Button
            variant="outline"
            className={cn(pill, showFilter && "border-[#bd252d]/40 bg-[#fdeceb]")}
            onClick={() => setShowFilter((s) => !s)}
            data-testid="toggle-filter"
          >
            <SlidersHorizontal /> {tx("gr.filter")}
          </Button>
        </div>
      </header>


      <LevelTabs facets={facets} level={level} onPick={(n) => setParam({ level: n ? String(n) : null, id: null })} />

      {showFilter && (
        <Card className="mb-4 rounded-3xl py-4">
          <CardContent className="grid gap-3 px-4 sm:grid-cols-2 lg:grid-cols-4">
            <Sel label={tx("gr.kategori")} value={params.get("category") ?? ""} onChange={(v) => setParam({ category: v })} testid="filter-category">
              <option value="">{tx("gr.semua_kategori")}</option>
              {facets?.categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Sel>
            <Sel label={tx("gr.status_belajar")} value={params.get("status") ?? ""} onChange={(v) => setParam({ status: v })} testid="filter-status">
              <option value="">{tx("gr.semua_status")}</option>
              {Object.entries(STATUS_LABEL).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </Sel>
            <Sel label={tx("gr.dokumen_sumber")} value={params.get("source_document_id") ?? ""} onChange={(v) => setParam({ source_document_id: v })} testid="filter-document">
              <option value="">{tx("gr.semua_sumber")}</option>
              {facets?.documents.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.filename} ({d.count})
                </option>
              ))}
            </Sel>
            <Sel label={tx("gr.kesulitan")} value={params.get("difficulty") ?? ""} onChange={(v) => setParam({ difficulty: v })}>
              <option value="">{tx("gr.semua")}</option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </Sel>
            <Sel label={tx("gr.kepemilikan")} value={params.get("owned") ?? ""} onChange={(v) => setParam({ owned: v })}>
              <option value="">{tx("gr.semua")}</option>
              <option value="true">{tx("gr.milikku_import_manual")}</option>
              <option value="false">{tx("gr.contoh_aplikasi")}</option>
            </Sel>
            <Sel label={tx("gr.urutkan")} value={params.get("sort") ?? ""} onChange={(v) => setParam({ sort: v })}>
              <option value="">{tx("gr.level_n5_ke_n1")}</option>
              <option value="recent">{tx("gr.baru_ditambahkan")}</option>
              <option value="studied">{tx("gr.terakhir_dipelajari")}</option>
              <option value="pattern">{tx("gr.bacaan")}</option>
            </Sel>
            <div className="flex flex-wrap items-end gap-2 sm:col-span-2">
              <Toggle on={params.get("favorite") === "true"} onClick={() => setParam({ favorite: params.get("favorite") ? null : "true" })} testid="filter-favorite">
                {tx("gr.favorit")}
              </Toggle>
              <Toggle on={params.get("recent") === "true"} onClick={() => setParam({ recent: params.get("recent") ? null : "true" })}>
                {tx("gr.baru_7_hari")}
              </Toggle>
              <Toggle on={params.get("needs_review") === "true"} onClick={() => setParam({ needs_review: params.get("needs_review") ? null : "true" })}>
                {tx("gr.needs_review")}
              </Toggle>
              <Button size="sm" variant="ghost" onClick={() => setParam(Object.fromEntries(FILTER_KEYS.map((k) => [k, null])))}>
                {tx("gr.reset")}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {error && <p className="bg-card text-destructive mb-3 rounded-lg border px-3 py-2 text-sm">{error}</p>}

      <div className="mb-2 flex justify-end gap-1">
        <Button size="sm" variant={view === "list" ? "default" : "outline"} className={cn(view === "list" && "vk-red border-transparent")} onClick={() => setView("list")} aria-label={tx("gr.tampilan_daftar")}>
          <List />
        </Button>
        <Button size="sm" variant={view === "cards" ? "default" : "outline"} className={cn(view === "cards" && "vk-red border-transparent")} onClick={() => setView("cards")} aria-label={tx("gr.tampilan_kartu")} data-testid="view-cards">
          <LayoutGrid />
        </Button>
      </div>

      {view === "cards" && items ? (
        <div className="bg-card space-y-6 rounded-3xl border p-4 sm:p-6" data-testid="grammar-cards">
          {LEVELS.filter((n) => !level || n === level).map((n) => {
            const group = items.filter((g) => g.jlpt_level === n);
            if (!group.length) return null;
            return (
              <section key={n}>
                <h2 className="mb-2 flex items-center gap-2 font-semibold">
                  <span className={cn("size-3 rounded-full", LEVEL_TONE[n].dot)} /> N{n} <Badge variant="outline">{group.length}</Badge>
                </h2>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                  {group.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => {
                        setView("list");
                        setParam({ id: g.id });
                      }}
                      className={cn("rounded-2xl border border-l-4 bg-white/75 p-3 text-left transition-shadow hover:shadow-md dark:bg-white/5", LEVEL_TONE[n].card)}
                    >
                      <span lang="ja" className="block truncate text-lg font-semibold">
                        {g.pattern}
                      </span>
                      <span className="text-muted-foreground block truncate text-xs">{g.meaning_id}</span>
                      <span className="mt-1 block text-[10px]">{STATUS_LABEL[g.state.status]}</span>
                    </button>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)]">
          <div className={cn(selected && "hidden lg:block")}>{list}</div>
          <div className={cn(!selected && "hidden lg:block")}>
            {selected && (
              <Button size="sm" variant="outline" className="mb-2 lg:hidden" onClick={() => setParam({ id: null })}>
                <ArrowLeft /> {tx("gr.kembali_ke_daftar")}
              </Button>
            )}
            {detail && detail.id === openId ? (
              <GrammarDetailPanel
                key={detail.id}
                g={detail}
                onChanged={(d) => {
                  setDetail(d);
                  setItems((xs) => (xs ?? []).map((x) => (x.id === d.id ? { ...x, state: d.state } : x)));
                }}
                onOpen={(id) => setParam({ id })}
                onEdit={() => setForm({ open: true, editing: detail })}
                onDeleted={() => setParam({ id: null })}
              />
            ) : items?.length ? (
              <Skeleton className="h-96 w-full" />
            ) : null}
          </div>
        </div>
      )}

      <section aria-label={tx("gr.ringkasan_belajar")} className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4" data-testid="grammar-stats">
        <Stat icon={<BookOpenText className="size-6" />} label={tx("gr.total_grammar")} value={all?.total} />
        <Stat icon={<Star className="size-6" />} label={tx("gr.favorit_saya")} value={all?.favorite} />
        <Stat icon={<CheckCircle2 className="size-6" />} label={tx("gr.sudah_dikuasai")} value={all?.mastered} />
        <Stat icon={<BarChart3 className="size-6" />} label={tx("gr.progress_belajar")} value={all ? `${all.progress_pct}%` : undefined} progress={all?.progress_pct} />
      </section>

      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{tx("gr.import_dokumen_grammar")}</DialogTitle>
            <DialogDescription>
              {tx("gr.pola_grammar_dideteksi_dari_dokumen")}
            </DialogDescription>
          </DialogHeader>
          <GrammarImportUploader />
        </DialogContent>
      </Dialog>

      {form.open && (
        <GrammarFormDialog
          key={form.editing?.id ?? "new"}
          open={form.open}
          onOpenChange={(o) => setForm((f) => ({ ...f, open: o }))}
          editing={form.editing}
          defaultLevel={level || undefined}
          onSaved={(g) => {
            setDetail(g);
            setParam({ id: g.id, level: level && level !== g.jlpt_level ? String(g.jlpt_level) : level ? String(level) : null });
          }}
        />
      )}
    </div>
  );
}

function Sel({
  label,
  value,
  onChange,
  children,
  testid,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  children: React.ReactNode;
  testid?: string;
}) {
  return (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <NativeSelect value={value} onChange={(e) => onChange(e.target.value)} data-testid={testid}>
        {children}
      </NativeSelect>
    </div>
  );
}

function Toggle({ on, onClick, children, testid }: { on: boolean; onClick: () => void; children: React.ReactNode; testid?: string }) {
  return (
    <Button size="sm" variant={on ? "default" : "outline"} onClick={onClick} data-testid={testid}>
      {children}
    </Button>
  );
}

function Stat({ icon, label, value, progress }: { icon: React.ReactNode; label: string; value: number | string | undefined; progress?: number }) {
  return (
    <article className="bg-card flex items-center gap-3 rounded-3xl border p-3 sm:gap-4 sm:p-4">
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/85 text-[#bd252d] shadow-sm sm:size-14 dark:bg-white/10 dark:text-[#ffb3b9]">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-muted-foreground text-xs sm:text-sm">{label}</p>
        {value === undefined ? (
          <Skeleton className="mt-1 h-7 w-14" />
        ) : (
          <p className="text-2xl leading-tight font-bold sm:text-[28px]" data-testid="grammar-stat-value">
            {value}
          </p>
        )}
        {progress !== undefined && (
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#f1d6cb]/70 dark:bg-white/10">
            <div className="vk-red h-full rounded-full" style={{ width: `${progress}%` }} />
          </div>
        )}
      </div>
    </article>
  );
}
