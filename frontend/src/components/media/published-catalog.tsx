"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { BookOpenCheck, ExternalLink, FileText, Film, Headphones, ImageIcon, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";
import { fmtDuration } from "@/lib/learning-material-schemas";
import { catalogItemSchema, fmtSize, type CatalogItem } from "@/lib/media-schemas";
import { cn } from "@/lib/utils";

const k = (s: string) => s as I18nKey;
const TYPES = ["all", "pdf", "audio", "video", "document", "image"] as const;

/**
 * Katalog Media Library untuk semua user: file sumber dari materi yang sudah DITERBITKAN di Content Studio.
 * Baca-saja. File dibuka lewat endpoint yang memeriksa izin (signed URL berumur pendek), tanpa path storage.
 */
export function PublishedCatalog() {
  const { t } = useI18n();
  const [items, setItems] = useState<CatalogItem[] | null>(null);
  const [error, setError] = useState(false);
  const [q, setQ] = useState("");
  const [type, setType] = useState<(typeof TYPES)[number]>("all");

  useEffect(() => {
    let alive = true;
    api("/media/published", catalogItemSchema.array())
      .then((x) => alive && setItems(x))
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, []);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (items ?? []).filter(
      (i) =>
        (type === "all" || i.file_type === type) &&
        (!needle || i.title.toLowerCase().includes(needle) || i.material_title.toLowerCase().includes(needle)),
    );
  }, [items, q, type]);

  if (error) return null;

  return (
    <section aria-labelledby="ml-published-title" className="bg-card rounded-3xl border p-4 sm:p-6" data-testid="published-catalog">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="ml-published-title" className="flex items-baseline gap-2 font-serif text-xl font-semibold text-[#2a1a22] dark:text-white">
            {t("ml.catalogTitle")}
            <span lang="ja" className="font-serif-jp text-sm font-normal text-[#a3172a] dark:text-[#ffb3b9]">
              教材
            </span>
          </h2>
          <p className="text-muted-foreground mt-1 text-sm">{t("ml.catalogDesc")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" aria-hidden />
            <Input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t("ml.catalogSearch")}
              aria-label={t("ml.catalogSearch")}
              className="h-9 w-56 rounded-full pl-9"
            />
          </div>
          <div className="flex flex-wrap gap-1" role="group" aria-label={t("ml.fileType")}>
            {TYPES.map((x) => (
              <button
                key={x}
                type="button"
                aria-pressed={type === x}
                onClick={() => setType(x)}
                className={cn(
                  "rounded-full border px-3 py-1 text-xs font-semibold",
                  type === x ? "border-[#a3172a] bg-[#fbe9e4] text-[#a3172a]" : "bg-white/70 dark:bg-white/5",
                )}
              >
                {x === "all" ? t("ml.allTypes") : t(k(`cs.type.${x}`))}
              </button>
            ))}
          </div>
        </div>
      </div>

      {items === null ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-36 rounded-2xl" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <p className="text-muted-foreground rounded-2xl border border-dashed bg-white/50 p-4 text-center text-sm dark:bg-white/5">
          {items.length === 0 ? t("ml.catalogEmpty") : t("ml.catalogNoMatch")}
        </p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((i) => {
            const Icon = i.file_type === "audio" ? Headphones : i.file_type === "video" ? Film : i.file_type === "image" ? ImageIcon : FileText;
            const href = i.source === "document" ? `/api/v1/imports/documents/${i.file_id}/file` : `/api/media?id=${i.file_id}`;
            return (
              <li
                key={`${i.material_id}-${i.file_id}`}
                className="flex flex-col rounded-2xl border border-[#f1d6cb] bg-white/80 p-4 shadow-sm dark:border-white/10 dark:bg-white/5"
                data-testid="catalog-item"
              >
                <div className="flex items-start gap-3">
                  <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-[#f7e6e1] text-[11px] font-bold text-[#a94b3f] dark:bg-white/10 dark:text-[#ffb3b9]">
                    {i.file_type === "pdf" ? "PDF" : <Icon className="size-5" aria-hidden />}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-semibold" title={i.title}>
                      {i.title}
                    </span>
                    <span className="text-muted-foreground block text-xs">
                      {[
                        t(k(`cs.type.${i.file_type}`)),
                        i.page_count ? t("cs.pages", { n: i.page_count }) : null,
                        i.duration_seconds ? fmtDuration(i.duration_seconds) : null,
                        i.size_bytes ? fmtSize(i.size_bytes) : null,
                      ]
                        .filter(Boolean)
                        .join(" • ")}
                    </span>
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="rounded-md bg-[#e8efe4] px-2 py-0.5 font-semibold text-[#56704a] dark:bg-emerald-500/15 dark:text-emerald-200">
                    {i.jlpt_level ? `N${i.jlpt_level}` : t("cs.unassigned")}
                  </span>
                  {i.category && <span className="rounded-md border px-2 py-0.5">{t(k(`cs.category.${i.category}`))}</span>}
                  <span className="text-muted-foreground">{i.role === "primary" ? t("cs.role.primary") : t(k(`cs.role.${i.role}`))}</span>
                </div>
                <p className="text-muted-foreground mt-2 truncate text-xs" title={i.material_title}>
                  {t("ml.partOf", { title: i.material_title })}
                </p>
                <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold">
                  <Link href={`/practice/materials/${i.material_id}`} className="inline-flex items-center gap-1 text-[#a3172a] hover:underline dark:text-[#ffb3b9]">
                    <BookOpenCheck className="size-3.5" aria-hidden /> {t("ml.study")}
                  </Link>
                  <a href={href} target="_blank" rel="noopener noreferrer" className="text-muted-foreground inline-flex items-center gap-1 hover:underline">
                    <ExternalLink className="size-3.5" aria-hidden /> {t("cs.openFile")}
                  </a>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
