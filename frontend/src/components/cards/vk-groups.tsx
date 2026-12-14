"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Download, Loader2, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { cardListSchema, type CardKind, type StudyCard } from "@/lib/card-schemas";
import { cn } from "@/lib/utils";
import { z } from "zod";
import { VK_LEVELS } from "./vk-dashboard";
import { tNow, useI18n, type I18nKey, type TVars } from "@/lib/i18n/auth-i18n";
import { localizeAttribution, localizeGroupTitle } from "@/lib/i18n/server-text";

const groupSchema = z.object({
  kind: z.enum(["vocabulary", "kanji"]),
  level: z.number(),
  number: z.number(),
  title: z.string(),
  size: z.number(),
  collected: z.number(),
  set_id: z.string().nullable().optional(),
  preview: z.string().default(""),
});
type Group = z.infer<typeof groupSchema>;
const groupListSchema = z.object({ items: z.array(groupSchema), source: z.string() });
const importOutSchema = z.object({ created: z.number(), existing: z.number() });

/** Pesan hasil simpan: 保存済み untuk yang baru tersimpan, 言葉あり untuk yang sudah ada di koleksi. */
export function importNotice(created: number, existing: number, unit: string, tx: (k: I18nKey, v?: TVars) => string) {
  if (created > 0) {
    toast.success("保存済み", {
      description: tx("cards.savedNew", { created, unit, existing: existing ? tx("cards.savedExisting", { existing }) : "" }),
    });
  } else {
    toast.info("言葉あり", { description: tx("cards.allExisting", { unit }) });
  }
}

export function VkGroups({
  level,
  favoriteCount,
  version,
  onChanged,
  onShowFavorites,
}: {
  level: number | null;
  favoriteCount: number;
  version: number;
  onChanged: () => void;
  onShowFavorites: () => void;
}) {
  const { t: tx } = useI18n();
  const [tab, setTab] = useState<"import" | "favorite">("import");
  return (
    <section className="bg-card rounded-3xl border p-4 sm:p-5" data-testid="vk-groups">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-bold text-[#a3172a] dark:text-[#ffb3b9]">{tx("cards.kelompok_kosakata_kanji")}</h2>
          <p className="text-muted-foreground text-xs sm:text-sm">
            {tx("cards.pilih_sumbernya_import_kelompok_100")}
          </p>
        </div>
        <div role="tablist" aria-label={tx("cards.sumber_kelompok")} className="flex gap-1 rounded-full border bg-white/80 p-1 dark:bg-white/5">
          {(
            [
              ["import", tx("cards.import_library")],
              ["favorite", tx("cards.favorit_favoritecount", { favoriteCount })],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                "rounded-full px-4 py-1.5 text-sm font-semibold",
                tab === id ? "vk-red text-white" : "hover:text-[#bd252d]",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {tab === "import" ? (
        <ImportGroups pageLevel={level} onChanged={onChanged} version={version} />
      ) : (
        <Favorites count={favoriteCount} version={version} onShowAll={onShowFavorites} />
      )}
    </section>
  );
}

function ImportGroups({ pageLevel, onChanged, version }: { pageLevel: number | null; onChanged: () => void; version: number }) {
  const { t: tx } = useI18n();
  const [kind, setKind] = useState<CardKind>("vocabulary");
  const [own, setOwn] = useState<number>(5);
  const level = pageLevel ?? own;
  const key = `${kind}|${level}|${version}`;
  const [data, setData] = useState<{ key: string; items: Group[]; source: string } | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    api(`/cards/groups?kind=${kind}&level=${level}`, groupListSchema)
      .then((r) => live && setData({ key, items: r.items, source: r.source }))
      .catch((e) => {
        if (!live) return;
        toast.error(e instanceof Error ? e.message : tNow("cards.gagal_memuat_kelompok"));
        setData({ key, items: [], source: "" });
      });
    return () => {
      live = false;
    };
  }, [key, kind, level, reload]);

  async function importGroup(g: Group) {
    setBusy(g.number);
    try {
      const r = await api("/cards/groups/import", importOutSchema, {
        method: "POST",
        body: { kind, level, number: g.number },
      });
      importNotice(r.created, r.existing, tx(kind === "kanji" ? "cards.unit.kanji" : "cards.unit.word"), tx);
      setReload((x) => x + 1);
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("cards.gagal_import"));
    } finally {
      setBusy(null);
    }
  }

  const current = data && data.key === key ? data : null;
  const unit = tx(kind === "kanji" ? "cards.unit.kanji" : "cards.unit.word");
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {(["vocabulary", "kanji"] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={kind === k}
            onClick={() => setKind(k)}
            className={cn(
              "rounded-full border px-4 py-1.5 text-sm font-medium",
              kind === k ? "border-[#bd252d] bg-[#fce9e4] text-[#a3172a] dark:bg-[#bd252d]/20 dark:text-[#ffb3b9]" : "bg-white/80 dark:bg-white/5",
            )}
          >
            {k === "kanji" ? tx("cards.kanji_library") : tx("cards.master_kotoba")}
          </button>
        ))}
        {pageLevel === null ? (
          <select
            aria-label={tx("cards.level_kelompok")}
            value={own}
            onChange={(e) => setOwn(Number(e.target.value))}
            className="h-9 rounded-full border bg-white/80 px-3 text-sm dark:bg-white/5"
          >
            {VK_LEVELS.map((l) => (
              <option key={l} value={l}>
                N{l}
              </option>
            ))}
          </select>
        ) : (
          <span className="text-muted-foreground text-sm">{tx("cards.level_n")}{pageLevel} {tx("cards.ikut_filter_di_atas")}</span>
        )}
      </div>
      {current === null ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28 rounded-2xl" />
          ))}
        </div>
      ) : current.items.length === 0 ? (
        <p className="text-muted-foreground py-6 text-center text-sm">{tx("cards.belum_ada_kelompok_untuk_n")}{level}.</p>
      ) : (
        <>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="vk-group-list">
            {current.items.map((g) => {
              const full = g.collected >= g.size;
              const pct = g.size ? Math.round((100 * g.collected) / g.size) : 0;
              return (
                <li key={g.number} className="flex flex-col gap-2 rounded-2xl border bg-white/80 p-3.5 dark:bg-white/5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-semibold">{localizeGroupTitle(g.title)}</span>
                    <span className="text-muted-foreground text-xs">
                      N{g.level} · {g.size} {unit}
                    </span>
                  </div>
                  {g.preview && (
                    <p lang="ja" className="text-muted-foreground font-jp truncate text-sm">
                      {g.preview}…
                    </p>
                  )}
                  <div className="h-1.5 overflow-hidden rounded-full bg-[#f9dcd7] dark:bg-white/10">
                    <div className="h-full rounded-full bg-[#bd252d]" style={{ width: `${pct}%` }} />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground text-xs">
                      {g.collected}/{g.size} {tx("cards.di_koleksi")}
                    </span>
                    <Button
                      size="sm"
                      variant={full ? "outline" : "default"}
                      disabled={busy !== null}
                      onClick={() => void importGroup(g)}
                      aria-label={tx("cards.import_title_n_level", { title: localizeGroupTitle(g.title), level: g.level })}
                    >
                      {busy === g.number ? <Loader2 className="animate-spin" /> : <Download />}
                      {full ? tx("cards.lengkap") : tx("cards.import")}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="text-muted-foreground mt-3 text-[11px]">
            {localizeAttribution(current.source)} {tx("cards.item_yang_sudah_ada_di")}
          </p>
        </>
      )}
    </div>
  );
}

function Favorites({ count, version, onShowAll }: { count: number; version: number; onShowAll: () => void }) {
  const { t: tx } = useI18n();
  const [items, setItems] = useState<{ v: number; list: StudyCard[] } | null>(null);
  useEffect(() => {
    let live = true;
    api("/cards?favorite=true&limit=24", cardListSchema)
      .then((r) => live && setItems({ v: version, list: r.items }))
      .catch(() => live && setItems({ v: version, list: [] }));
    return () => {
      live = false;
    };
  }, [version]);
  const list = items && items.v === version ? items.list : null;
  return (
    <div className="space-y-3" data-testid="vk-favorites">
      <p className="rounded-2xl border border-dashed bg-white/60 p-3 text-sm dark:bg-white/5">
        <Star className="mr-1 inline size-4 text-[#bd252d]" />
        {tx("cards.saat_latihan_atau_membuka_soal")}{" "}
        <b>{tx("cards.favorit")}</b>{tx("cards.kalau_belum_ada_di_koleksi")} <b lang="ja">保存済み</b>{tx("cards.kalau_sudah_ada_muncul")}{" "}
        <b lang="ja">言葉あり</b>.
      </p>
      {list === null ? (
        <Skeleton className="h-16 rounded-2xl" />
      ) : list.length === 0 ? (
        <p className="text-muted-foreground text-sm">{tx("cards.belum_ada_favorit")}</p>
      ) : (
        <>
          <ul className="flex flex-wrap gap-2">
            {list.map((c) => (
              <li key={c.id} lang="ja">
                <Link
                  href={c.kind === "kanji" ? `/cards/kanji/${encodeURIComponent(c.term)}` : `/cards/word/${c.id}`}
                  className="font-jp block rounded-xl border bg-white/85 px-3 py-1.5 hover:border-[#bd252d] dark:bg-white/5"
                >
                  <span className={c.kind === "kanji" ? "font-serif-jp text-xl" : "font-semibold"}>{c.term}</span>
                  {c.kind !== "kanji" && c.reading && c.reading !== c.term && (
                    <span className="text-muted-foreground ml-1 text-xs">{c.reading}</span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
          <Button variant="outline" className="bg-card" onClick={onShowAll}>
            {tx("cards3.lihat_semua_favorit")}{count})
          </Button>
        </>
      )}
    </div>
  );
}
