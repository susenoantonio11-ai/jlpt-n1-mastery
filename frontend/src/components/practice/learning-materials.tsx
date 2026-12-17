"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowRight, FileText, FolderOpen, Headphones, Loader2, Search, Video } from "lucide-react";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useI18n, INTL_LOCALE, type I18nKey } from "@/lib/i18n/auth-i18n";
import { fmtDuration, materialListSchema, materialSchema, type Material, type MaterialList } from "@/lib/learning-material-schemas";
import type { Category } from "@/lib/schemas";
import { cn } from "@/lib/utils";

const k = (s: string) => s as I18nKey;
const LEVELS = [1, 2, 3, 4, 5] as const;

const STATUS_TONE: Record<Material["status"], string> = {
  ready: "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-200 dark:border-emerald-400/30",
  processing: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:border-amber-400/30",
  needs_review: "bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-500/15 dark:text-orange-200 dark:border-orange-400/30",
  not_processed: "bg-stone-100 text-stone-700 border-stone-200 dark:bg-white/10 dark:text-stone-200 dark:border-white/15",
  failed: "bg-red-50 text-red-800 border-red-200 dark:bg-red-500/15 dark:text-red-200 dark:border-red-400/30",
};

/**
 * Learning Materials di Learning Center: file nyata dari Document Import dan Media Library (API /learning-materials).
 * Level JLPT dibagi dengan pilihan level halaman (satu sumber): memilih level di sini juga mengubah level latihan.
 * Kategori mengikuti kategori yang dipilih di Learning Category bila tepat satu yang dipilih.
 */
export function LearningMaterials({
  level,
  onLevel,
  category,
  onCategory,
  includeUnverified,
  practice,
}: {
  level: number | null;
  onLevel: (l: number | null) => void;
  /** Learning Category: satu sumber untuk materi dan soal latihan (null = semua kategori). */
  category: Category | null;
  onCategory: (c: Category | null) => void;
  includeUnverified: boolean;
  /** Tanpa materi dipilih, Start Learning memulai sesi dari mode belajar yang dipilih (Study/Random/Review/Bookmarks). */
  practice: { ready: boolean; busy: boolean; start: () => void };
}) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [unassigned, setUnassigned] = useState(false);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [data, setData] = useState<{ key: string; list: MaterialList | null; error: boolean } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [levelEdit, setLevelEdit] = useState<string | null>(null);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(query.trim()), 250);
    return () => clearTimeout(id);
  }, [query]);

  const effCategory = category ?? "";
  const params = new URLSearchParams();
  if (unassigned) params.set("level", "unassigned");
  else if (level) params.set("level", String(level));
  if (effCategory) params.set("category", effCategory);
  if (debounced) params.set("q", debounced);
  if (includeUnverified) params.set("include_unverified_keys", "true");
  const key = `${params.toString()}#${reload}`;

  useEffect(() => {
    let alive = true;
    api(`/learning-materials?${key.split("#")[0]}`, materialListSchema)
      .then((list) => alive && setData({ key, list, error: false }))
      .catch(() => alive && setData({ key, list: null, error: true }));
    return () => {
      alive = false;
    };
  }, [key]);

  const loading = data?.key !== key;
  const list = data?.list ?? null;
  const items = useMemo(() => list?.items ?? [], [list]);
  const current = items.find((m) => m.id === selected) ?? null;
  const allCount = list ? Object.values(list.by_level).reduce((a, b) => a + b, 0) + list.unassigned : null;
  const dateFmt = new Intl.DateTimeFormat(INTL_LOCALE[locale], { dateStyle: "medium" });

  function onLevelChange(v: string) {
    setSelected(null);
    if (v === "unassigned") {
      setUnassigned(true);
      onLevel(null);
    } else {
      setUnassigned(false);
      onLevel(v ? Number(v) : null);
    }
  }

  async function saveLevel(m: Material, v: string) {
    try {
      const out = await api(`/learning-materials/${m.id}`, materialSchema, {
        method: "PATCH",
        body: { jlpt_level: v ? Number(v) : null },
      });
      toast.success(t("lm.confirmSaved"));
      setLevelEdit(null);
      setReload((x) => x + 1);
      if (out.jlpt_level && !unassigned && level && out.jlpt_level !== level) setSelected(null);
    } catch {
      toast.error(t("lm.confirmError"));
    }
  }

  function start() {
    if (!current) {
      practice.start();
      return;
    }
    if (current.status !== "ready" || busy) return;
    setBusy(true);
    router.push(`/practice/materials/${current.id}${includeUnverified ? "?ai_keys=1" : ""}`);
    setTimeout(() => setBusy(false), 8000);
  }

  const matchText =
    list === null
      ? ""
      : level && !unassigned
        ? t("lm.matchLevel", { n: list.total, level })
        : t("lm.matchCount", { n: list.total });

  return (
    <section aria-labelledby="lm-title" className="pc-card flex min-w-0 flex-col p-4 sm:p-5" data-testid="learning-materials">
      <h2 id="lm-title" className="pc-heading flex items-center gap-2 text-xl font-bold sm:text-2xl">
        <FolderOpen className="size-6" aria-hidden /> {t("lm.title")}
      </h2>
      <p className="mt-0.5 text-xs text-[var(--pc-muted)]">{t("lm.subtitle")}</p>

      <div className="mt-3 grid gap-x-2 gap-y-1 text-xs font-semibold text-[var(--pc-accent)] max-sm:hidden sm:grid-cols-[minmax(0,11rem)_minmax(0,11rem)_minmax(0,1fr)]" aria-hidden>
        <span>{t("lm.levelLabel")}</span>
        <span>{t("lm.categoryLabel")}</span>
        <span>{t("lm.searchLabel")}</span>
      </div>
      <div className="mt-1 grid gap-2 sm:grid-cols-[minmax(0,11rem)_minmax(0,11rem)_minmax(0,1fr)]">
        <label className="sr-only" htmlFor="lm-level">
          {t("lm.levelLabel")}
        </label>
        <NativeSelect
          id="lm-level"
          data-testid="lm-level"
          className="w-full"
          value={unassigned ? "unassigned" : level ? String(level) : ""}
          onChange={(e) => onLevelChange(e.target.value)}
        >
          <option value="">{t("lm.levelAll", { n: allCount ?? "…" })}</option>
          {LEVELS.map((l) => (
            <option key={l} value={l}>
              {t("lm.levelOption", { n: l, count: list?.by_level[String(l)] ?? 0 })}
            </option>
          ))}
          <option value="unassigned">{t("lm.levelUnassigned", { n: list?.unassigned ?? 0 })}</option>
        </NativeSelect>
        <label className="sr-only" htmlFor="lm-category">
          {t("lm.categoryLabel")}
        </label>
        <NativeSelect
          id="lm-category"
          data-testid="lm-category"
          className="w-full"
          value={effCategory}
          onChange={(e) => {
            setSelected(null);
            onCategory((e.target.value || null) as Category | null);
          }}
        >
          <option value="">{t("lm.categoryAll")}</option>
          {(["vocabulary", "kanji", "grammar", "reading", "listening"] as const).map((c) => (
            <option key={c} value={c}>
              {t(k(`practice.cat_${c}`))}
            </option>
          ))}
        </NativeSelect>
        <div className="relative min-w-0">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[var(--pc-muted)]" aria-hidden />
          <label className="sr-only" htmlFor="lm-q">
            {t("lm.searchLabel")}
          </label>
          <Input
            id="lm-q"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("lm.searchPlaceholder")}
            className="pl-9"
            maxLength={120}
          />
        </div>
      </div>

      <div className="mt-3 min-h-40 flex-1">
        {data?.error && !loading ? (
          <p className="text-sm text-[var(--pc-accent)]" role="alert">
            {t("lm.loadError")}{" "}
            <button type="button" className="font-semibold underline" onClick={() => setReload((x) => x + 1)}>
              {t("lm.retry")}
            </button>
          </p>
        ) : loading && !list ? (
          <div className="space-y-2">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : items.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[var(--pc-card-border)] p-4 text-sm text-[var(--pc-muted)]" data-testid="lm-empty">
            {allCount ? t("lm.emptyFilter") : t("lm.empty")}{" "}
            {!allCount && (
              <>
                <Link href="/import" className="font-medium text-[var(--pc-accent)] underline">
                  {t("lm.source_document")}
                </Link>
                {" · "}
                <Link href="/media" className="font-medium text-[var(--pc-accent)] underline">
                  {t("lm.source_media")}
                </Link>
              </>
            )}
          </p>
        ) : (
          <ul
            className={cn("max-h-[26rem] space-y-2 overflow-y-auto pr-1", loading && "opacity-60")}
            role="radiogroup"
            aria-label={t("lm.listLabel")}
            data-testid="lm-list"
          >
            {items.map((m) => {
              const on = selected === m.id;
              const Icon = m.file_type === "audio" ? Headphones : m.file_type === "video" ? Video : FileText;
              const meta = [
                t(k(`lm.type_${m.file_type}`)),
                m.page_count ? t("lm.pages", { n: m.page_count }) : null,
                m.duration_seconds ? fmtDuration(m.duration_seconds) : null,
                m.question_count ? t("lm.questions", { n: m.question_count }) : null,
                m.category ? t(k(`practice.cat_${m.category}`)) : null,
                dateFmt.format(new Date(m.updated_at)),
              ].filter(Boolean);
              return (
                <li key={m.id}>
                  <div
                    role="radio"
                    aria-checked={on}
                    tabIndex={0}
                    onClick={() => setSelected(m.id)}
                    onDoubleClick={() => m.status === "ready" && router.push(`/practice/materials/${m.id}`)}
                    onKeyDown={(e) => {
                      if (e.key === " " || e.key === "Enter") {
                        e.preventDefault();
                        setSelected(m.id);
                      }
                    }}
                    data-testid="lm-item"
                    className="pc-tile flex cursor-pointer items-start gap-3 p-3"
                  >
                    <span
                      className="grid size-11 shrink-0 place-items-center rounded-xl bg-[var(--pc-icon-bg)] text-xs font-bold text-[var(--pc-accent)]"
                      aria-hidden
                    >
                      {m.file_type === "pdf" ? "PDF" : <Icon className="size-5" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-start justify-between gap-2">
                        <span lang="ja" className="truncate text-[15px] font-bold text-[var(--pc-title)]" title={m.title}>
                          {m.title}
                        </span>
                        <span
                          className={cn("shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold", STATUS_TONE[m.status])}
                          data-testid="lm-status"
                        >
                          {t(k(`lm.status_${m.status}`))}
                        </span>
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-[var(--pc-text)]">
                        {m.owned ? `${t(k(`lm.source_${m.source}`))} / ${m.folder_path ?? t("lm.noFolder")}` : t("lm.publishedLibrary")}
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--pc-muted)]">
                        <span
                          className={cn(
                            "rounded-full border px-2 py-px font-semibold",
                            m.jlpt_level ? "border-[var(--pc-card-border)] text-[var(--pc-accent)]" : "border-dashed",
                          )}
                          title={m.level_source === "user" ? t("lm.levelFromUser") : m.level_source === "folder" ? t("lm.levelFromFolder") : undefined}
                        >
                          {m.jlpt_level ? `N${m.jlpt_level}` : t("lm.unassigned")}
                        </span>
                        {m.publish_status === "published" && (
                          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-px font-semibold text-emerald-800 dark:border-emerald-400/30 dark:bg-emerald-500/15 dark:text-emerald-200" data-testid="lm-published">
                            {t("lm.published")}
                          </span>
                        )}
                        {meta.join(" • ")}
                        {m.progress_total ? <span>· {t("lm.progress", { pos: Math.min((m.progress_position ?? 0) + 1, m.progress_total), total: m.progress_total })}</span> : null}
                      </span>
                      {on && (
                        <span className="mt-2 flex flex-wrap items-center gap-2 text-xs" onClick={(e) => e.stopPropagation()}>
                          {m.status !== "ready" && m.status_reason && (
                            <span className="w-full text-[var(--pc-accent)]" data-testid="lm-reason">
                              {t("lm.notReadyHint", { reason: m.status_reason })}
                            </span>
                          )}
                          {!m.owned ? null : levelEdit === m.id ? (
                            <NativeSelect
                              aria-label={t("lm.confirmLevel")}
                              className="h-8! w-auto"
                              defaultValue={m.level_source === "user" ? String(m.jlpt_level) : ""}
                              onChange={(e) => void saveLevel(m, e.target.value)}
                            >
                              <option value="">{m.folder_level ? `${t("lm.levelUseFolder")} (N${m.folder_level})` : t("lm.unassigned")}</option>
                              {LEVELS.map((l) => (
                                <option key={l} value={l}>
                                  N{l}
                                </option>
                              ))}
                            </NativeSelect>
                          ) : (
                            <button
                              type="button"
                              className="font-semibold text-[var(--pc-accent)] underline-offset-2 hover:underline"
                              onClick={() => setLevelEdit(m.id)}
                            >
                              {t("lm.confirmLevel")}
                            </button>
                          )}
                          {m.owned && <Link
                            href={m.source === "document" ? "/import" : "/resources/content-studio/files"}
                            className="text-[var(--pc-muted)] underline-offset-2 hover:underline"
                          >
                            {t("lm.openSource", { source: t(k(`lm.source_${m.source}`)) })}
                          </Link>}
                        </span>
                      )}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-[var(--pc-muted)]" aria-live="polite" data-testid="lm-count">
          {current && current.status !== "ready" ? t("lm.selectHint") : current ? matchText : `${matchText} · ${t("lm.startHint")}`}
        </p>
        <button
          type="button"
          onClick={start}
          disabled={current ? current.status !== "ready" || busy : !practice.ready}
          data-testid="lm-start"
          className="vk-red inline-flex h-11 items-center justify-center gap-2 rounded-full px-7 text-base font-bold text-white shadow-[0_10px_22px_rgb(178_34_42/0.24)] transition-[filter] hover:brightness-105 focus-visible:ring-4 focus-visible:ring-[var(--pc-accent)]/30 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-55"
        >
          {busy || practice.busy ? <Loader2 className="size-4 animate-spin" /> : null}
          {current?.progress_total ? t("lm.continue") : t("lm.start")} <ArrowRight className="size-4" />
        </button>
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-[var(--pc-muted)]">{t("lm.rules")}</p>
    </section>
  );
}
