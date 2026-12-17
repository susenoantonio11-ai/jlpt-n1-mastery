"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Eye, FileText, Film, Headphones, Layers } from "lucide-react";
import { JLPT_CATEGORIES, STAGE_TONE, type StudioItem } from "@/lib/content-studio-schemas";
import { INTL_LOCALE, useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";
import { cn } from "@/lib/utils";

const k = (s: string) => s as I18nKey;

export function StageBadge({ stage }: { stage: StudioItem["stage"] }) {
  const { t } = useI18n();
  return (
    <span
      className={cn("inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold", STAGE_TONE[stage])}
      data-testid="cs-stage"
    >
      {t(k(`cs.stage.${stage}`))}
    </span>
  );
}

export function TypeIcon({ item, className }: { item: Pick<StudioItem, "file_type" | "is_package">; className?: string }) {
  const Icon = item.is_package ? Layers : item.file_type === "audio" ? Headphones : item.file_type === "video" ? Film : FileText;
  return <Icon className={className} aria-hidden />;
}

/**
 * Jumlah soal per kategori (漢字 19 · 言葉 32 ...) dari record soal yang benar-benar tersimpan.
 * Kategori target tanpa soal ditampilkan redup dengan angka 0 (tidak pernah dikarang).
 */
export function CategoryCounts({
  counts,
  targets = [],
  showZeroTargets = true,
}: {
  counts: Record<string, number>;
  targets?: string[];
  showZeroTargets?: boolean;
}) {
  const { t } = useI18n();
  const shown = JLPT_CATEGORIES.filter((c) => (counts[c.id] ?? 0) > 0 || (showZeroTargets && targets.includes(c.id)));
  if (!shown.length) return <span className="text-xs text-[var(--cs-muted)]">–</span>;
  return (
    <span className="flex flex-wrap gap-1" data-testid="cs-cat-counts">
      {shown.map((c) => {
        const n = counts[c.id] ?? 0;
        const outside = targets.length > 0 && !targets.includes(c.id);
        return (
          <span
            key={c.id}
            className={cn("cs-count", n === 0 && "opacity-55", outside && "cs-count-warn")}
            title={`${t(k(`cs.category.${c.id}`))}${outside ? ` · ${t("cs2.outsideTarget")}` : ""}`}
          >
            <span lang="ja">{c.ja}</span>
            <b className="tabular-nums">{n}</b>
          </span>
        );
      })}
    </span>
  );
}

export function ItemTable({ items, action }: { items: StudioItem[]; action?: (i: StudioItem) => ReactNode }) {
  const { t, locale } = useI18n();
  const dateFmt = new Intl.DateTimeFormat(INTL_LOCALE[locale], { dateStyle: "medium", timeStyle: "short" });
  return (
    <div className="overflow-x-auto">
      <table className="cs-table w-full min-w-[860px] text-sm" data-testid="cs-queue">
        <thead>
          <tr>
            <th scope="col">{t("cs2.col.title")}</th>
            <th scope="col">JLPT</th>
            <th scope="col">{t("cs2.col.categories")}</th>
            <th scope="col" className="text-right">
              {t("cs2.col.questions")}
            </th>
            <th scope="col">{t("cs.col.status")}</th>
            <th scope="col">{t("cs.col.updated")}</th>
            <th scope="col" className="text-right">
              {t("cs2.col.action")}
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.id} data-testid="cs-row">
              <td className="max-w-[20rem]">
                <Link href={`/resources/content-studio/${i.id}`} className="cs-row-link flex items-center gap-3">
                  <span className="cs-icon">
                    <TypeIcon item={i} className="size-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-[var(--cs-title)]" title={i.title}>
                      {i.title}
                    </span>
                    <span className="block truncate text-xs text-[var(--cs-muted)]">
                      {[i.is_package ? t("cs.typePackage", { n: i.package_count + 1 }) : t(k(`cs.type.${i.file_type}`)), i.folder_path]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                </Link>
              </td>
              <td>
                {i.jlpt_level ? <span className="cs-level-tag">N{i.jlpt_level}</span> : <span className="text-xs text-[var(--cs-muted)]">{t("cs.unassigned")}</span>}
              </td>
              <td>
                <CategoryCounts counts={i.category_counts} targets={i.target_categories} showZeroTargets={false} />
              </td>
              <td className="text-right tabular-nums">
                {i.question_count}
                {i.question_count > i.gradable_count && (
                  <span className="block text-[10px] text-[var(--cs-muted)]">{t("cs2.withKey", { n: i.gradable_count })}</span>
                )}
              </td>
              <td>
                <StageBadge stage={i.stage} />
              </td>
              <td className="whitespace-nowrap text-xs text-[var(--cs-muted)]">{dateFmt.format(new Date(i.updated_at))}</td>
              <td className="text-right">
                {action ? (
                  action(i)
                ) : (
                  <Link href={`/resources/content-studio/${i.id}`} className="cs-icon-btn" aria-label={t("cs2.viewItem", { title: i.title })}>
                    <Eye className="size-4" aria-hidden />
                  </Link>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

