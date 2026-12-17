"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowRight, FileText, Film, Headphones, Layers, Plus, RefreshCw, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { CATEGORIES, STAGE_TONE, STAGES, studioListSchema, type StudioItem, type StudioList } from "@/lib/content-studio-schemas";
import { INTL_LOCALE, useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";
import { cn } from "@/lib/utils";
import { ImportWizard } from "./import-wizard";

const k = (s: string) => s as I18nKey;
const CARDS = ["total", "processing", "needs_review", "ready_to_publish", "published", "failed"] as const;
const ACTIVE = new Set(["processing"]);

export function StageBadge({ stage }: { stage: StudioItem["stage"] }) {
  const { t } = useI18n();
  return (
    <span
      className={cn("inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold", STAGE_TONE[stage])}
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
 * Content Studio: dashboard ringkas, antrean konten dengan filter, dan tombol Import Content.
 * Semua angka dari API (status job, soal, transkrip, status terbit). Progres tidak pernah dikarang.
 */
export function ContentStudio() {
  const { t, locale } = useI18n();
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [stage, setStage] = useState("");
  const [type, setType] = useState("");
  const [category, setCategory] = useState("");
  const [level, setLevel] = useState("");
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<{ key: string; list: StudioList | null; error: string | null } | null>(null);
  const [wizard, setWizard] = useState(false);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(query.trim()), 250);
    return () => clearTimeout(id);
  }, [query]);

  const params = new URLSearchParams();
  if (stage) params.set("stage", stage);
  if (type) params.set("file_type", type);
  if (category) params.set("category", category);
  if (level) params.set("level", level);
  if (debounced) params.set("q", debounced);
  const key = `${params.toString()}#${reload}`;

  useEffect(() => {
    let alive = true;
    api(`/content-studio/items?${key.split("#")[0]}`, studioListSchema)
      .then((list) => alive && setData({ key, list, error: null }))
      .catch((e: unknown) => alive && setData({ key, list: null, error: e instanceof Error ? e.message : "error" }));
    return () => {
      alive = false;
    };
  }, [key]);

  const list = data?.list ?? null;
  const loading = data?.key !== key;
  // Selama ada konten yang diproses, segarkan status dari backend secara berkala (bukan progres palsu)
  const hasActive = useMemo(() => (list?.items ?? []).some((i) => ACTIVE.has(i.stage)), [list]);
  useEffect(() => {
    if (!hasActive) return;
    const id = setInterval(() => setReload((x) => x + 1), 8000);
    return () => clearInterval(id);
  }, [hasActive]);

  const by = list?.summary.by_stage ?? {};
  const value = (c: (typeof CARDS)[number]) => (c === "total" ? (list?.summary.total ?? 0) : (by[c] ?? 0));
  const dateFmt = new Intl.DateTimeFormat(INTL_LOCALE[locale], { dateStyle: "medium" });
  const filtered = Boolean(stage || type || category || level || debounced);

  return (
    <div className="manabi-studio" data-testid="content-studio">
      <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="cs-eyebrow">{t("nav.group.resources")}</p>
          <h1 className="cs-title">{t("cs.title")}</h1>
          <p className="cs-sub">{t("cs.subtitle")}</p>
        </div>
        <button type="button" className="cs-primary" onClick={() => setWizard(true)} data-testid="cs-import">
          <Plus className="size-4" aria-hidden /> {t("cs.import")}
        </button>
      </header>

      <section aria-label={t("cs.overview")} className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {CARDS.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setStage(c === "total" ? "" : stage === c ? "" : c)}
            aria-pressed={c === "total" ? !stage : stage === c}
            className="cs-stat text-left"
            data-testid={`cs-stat-${c}`}
          >
            <span className="cs-stat-label">{c === "total" ? t("cs.card.total") : t(k(`cs.stage.${c}`))}</span>
            <span className="cs-stat-value">{list ? String(value(c)).padStart(2, "0") : "–"}</span>
          </button>
        ))}
      </section>

      <section aria-labelledby="cs-queue-title" className="cs-card mt-6 p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 id="cs-queue-title" className="cs-h2">
            {t("cs.queue")}
          </h2>
          <button
            type="button"
            className="cs-ghost"
            onClick={() => setReload((x) => x + 1)}
            aria-label={t("cs.refresh")}
          >
            <RefreshCw className={cn("size-4", loading && "animate-spin")} aria-hidden /> {t("cs.refresh")}
          </button>
        </div>
        <div className="mb-4 grid gap-2 md:grid-cols-[minmax(0,1.6fr)_repeat(4,minmax(0,1fr))]">
          <label className="relative">
            <span className="sr-only">{t("cs.search")}</span>
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[var(--cs-muted)]" aria-hidden />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("cs.searchPlaceholder")} className="pl-9" type="search" />
          </label>
          <NativeSelect aria-label={t("cs.filter.status")} value={stage} onChange={(e) => setStage(e.target.value)}>
            <option value="">{t("cs.filter.allStatus")}</option>
            {STAGES.map((s) => (
              <option key={s} value={s}>
                {t(k(`cs.stage.${s}`))}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect aria-label={t("cs.filter.type")} value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">{t("cs.filter.allTypes")}</option>
            {["pdf", "document", "audio", "video", "package"].map((s) => (
              <option key={s} value={s}>
                {t(k(`cs.type.${s}`))}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect aria-label={t("cs.filter.category")} value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">{t("cs.filter.allCategories")}</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(k(`cs.category.${c}`))}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect aria-label={t("cs.filter.level")} value={level} onChange={(e) => setLevel(e.target.value)}>
            <option value="">{t("cs.filter.allLevels")}</option>
            {[1, 2, 3, 4, 5].map((l) => (
              <option key={l} value={l}>
                N{l}
              </option>
            ))}
            <option value="unassigned">{t("cs.unassigned")}</option>
          </NativeSelect>
        </div>

        {data?.error && !loading ? (
          <div role="alert" className="cs-empty">
            <AlertTriangle className="mx-auto mb-2 size-6 text-[var(--cs-accent)]" aria-hidden />
            <p className="font-semibold">{t("cs.loadError")}</p>
            <p className="mt-1 text-xs">{data.error}</p>
            <button type="button" className="cs-ghost mx-auto mt-3" onClick={() => setReload((x) => x + 1)}>
              {t("cs.retry")}
            </button>
          </div>
        ) : !list ? (
          <div className="space-y-2" aria-busy>
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-14 rounded-xl" />
            ))}
          </div>
        ) : list.items.length === 0 ? (
          <div className="cs-empty" data-testid="cs-empty">
            <p className="font-semibold">{filtered ? t("cs.emptyFilter") : t("cs.empty")}</p>
            {!filtered && (
              <button type="button" className="cs-primary mx-auto mt-4" onClick={() => setWizard(true)}>
                <Plus className="size-4" aria-hidden /> {t("cs.import")}
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="cs-table w-full min-w-[720px] text-sm" data-testid="cs-queue">
              <thead>
                <tr>
                  <th scope="col">{t("cs.col.content")}</th>
                  <th scope="col">{t("cs.col.type")}</th>
                  <th scope="col">JLPT</th>
                  <th scope="col">{t("cs.col.category")}</th>
                  <th scope="col">{t("cs.col.status")}</th>
                  <th scope="col">{t("cs.col.updated")}</th>
                  <th scope="col">
                    <span className="sr-only">{t("cs.open")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.items.map((i) => (
                  <tr key={i.id} data-testid="cs-row">
                    <td className="max-w-[22rem]">
                      <Link href={`/resources/content-studio/${i.id}`} className="cs-row-link flex items-center gap-3">
                        <span className="cs-icon">
                          <TypeIcon item={i} className="size-4" />
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate font-semibold text-[var(--cs-title)]" title={i.title}>
                            {i.title}
                          </span>
                          <span className="block truncate text-xs text-[var(--cs-muted)]">
                            {[
                              i.folder_path,
                              i.question_count ? t("cs.questions", { n: i.gradable_count, total: i.question_count }) : null,
                            ]
                              .filter(Boolean)
                              .join(" · ") || t("cs.noFolder")}
                          </span>
                        </span>
                      </Link>
                    </td>
                    <td className="text-[var(--cs-muted)]">
                      {i.is_package ? t("cs.typePackage", { n: i.package_count + 1 }) : t(k(`cs.type.${i.file_type}`))}
                    </td>
                    <td>{i.jlpt_level ? `N${i.jlpt_level}` : <span className="text-[var(--cs-muted)]">{t("cs.unassigned")}</span>}</td>
                    <td className="text-[var(--cs-muted)]">{i.category ? t(k(`cs.category.${i.category}`)) : "–"}</td>
                    <td>
                      <StageBadge stage={i.stage} />
                    </td>
                    <td className="whitespace-nowrap text-[var(--cs-muted)]">{dateFmt.format(new Date(i.updated_at))}</td>
                    <td className="text-right">
                      <Link
                        href={`/resources/content-studio/${i.id}`}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--cs-accent)] hover:underline"
                      >
                        {i.stage === "needs_review" || i.stage === "ready_to_publish" ? t("cs.review") : t("cs.open")}
                        <ArrowRight className="size-3.5" aria-hidden />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-4 text-[11px] leading-relaxed text-[var(--cs-muted)]">{t("cs.rules")}</p>
      </section>

      <ImportWizard open={wizard} onOpenChange={setWizard} onDone={() => setReload((x) => x + 1)} />
    </div>
  );
}
