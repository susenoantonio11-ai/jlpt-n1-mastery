"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, BarChart3, ChevronRight, CircleAlert, Database, FileText, Layers, Library, X } from "lucide-react";
import { useAuth } from "@/components/auth/auth-provider";
import { VkOrnaments } from "@/components/cards/vk-dashboard";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { INTL_LOCALE, useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";
import { GROUP_JA, LEARNING_GROUPS, mediaAnalyticsSchema, type MediaAnalytics } from "@/lib/question-bank-schemas";
import { cn } from "@/lib/utils";

const k = (s: string) => s as I18nKey;
const STUDIO = ["grammar", "kanji", "vocabulary"] as const;
const STUDIO_ICON: Record<(typeof STUDIO)[number], string> = { grammar: "文", kanji: "漢", vocabulary: "語" };

/**
 * Media Library: dashboard analitik BACA-SAJA dari resources yang ditransfer dari Question Bank.
 * Tidak ada upload, edit, review, publish, atau transfer. Semua angka dari agregasi backend (/media/analytics).
 * Diagram memakai satu hue (besaran), setiap batang adalah tombol (keyboard + tooltip) yang memfilter dashboard,
 * dan setiap diagram punya tampilan tabel alternatif.
 */
export function MediaAnalyticsDashboard() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const lv = Number(sp.get("level"));
  // 0 = record Question Bank yang belum diberi level (bucket "No level")
  const level = sp.get("level") !== null && [0, 1, 2, 3, 4, 5].includes(lv) ? lv : null;
  const groupParam = sp.get("group");
  const group = LEARNING_GROUPS.some((g) => g.id === groupParam) ? groupParam : null;
  const [data, setData] = useState<MediaAnalytics | null>(null);
  const [error, setError] = useState(false);
  const [studioTab, setStudioTab] = useState<(typeof STUDIO)[number]>("grammar");
  const { user } = useAuth();
  const nf = useMemo(() => new Intl.NumberFormat(INTL_LOCALE[locale]), [locale]);

  // Tautan lama Media Library (?folder= / ?asset=) milik pengelola file: admin diarahkan ke File Manager
  useEffect(() => {
    if (user?.role === "admin" && (sp.get("folder") || sp.get("asset"))) {
      router.replace(`/resources/content-studio/files?${sp.toString()}`);
    }
  }, [user, sp, router]);
  const df = useMemo(() => new Intl.DateTimeFormat(INTL_LOCALE[locale], { dateStyle: "medium", timeStyle: "short" }), [locale]);

  useEffect(() => {
    let alive = true;
    const p = new URLSearchParams();
    if (level !== null) p.set("level", String(level));
    if (group) p.set("group", group);
    api(`/media/analytics${p.size ? `?${p}` : ""}`, mediaAnalyticsSchema)
      .then((x) => {
        if (!alive) return;
        setData(x);
        setError(false);
      })
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [level, group]);

  const setFilter = (patch: { level?: number | null; group?: string | null }) => {
    const next = new URLSearchParams(sp.toString());
    for (const [key, v] of Object.entries(patch)) {
      if (v === null || v === undefined) next.delete(key);
      else next.set(key, String(v));
    }
    const s = next.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };

  const lvLabel = (l: number) => (l ? `N${l}` : t("mla.noLevel"));
  // Urutan N5 -> N1, lalu "No level" (hanya bila ada soal tanpa level)
  const levelRows = (data?.by_level ?? [])
    .filter((b) => b.level !== 0 || b.questions > 0 || level === 0)
    .slice()
    .sort((a, b) => (b.level || -1) - (a.level || -1))
    .map((b) => ({ id: String(b.level), label: lvLabel(b.level), value: b.questions, sub: b.resources, active: level === b.level }));
  const groupRows = (data?.by_group ?? []).map((g) => ({
    id: g.group,
    label: GROUP_JA[g.group] ?? g.group,
    value: g.questions,
    sub: g.resources,
    active: group === g.group,
  }));
  const studioLevels = (data?.library_studio[studioTab]?.["0"] ?? 0) > 0 ? [5, 4, 3, 2, 1, 0] : [5, 4, 3, 2, 1];
  const studioRows = studioLevels.map((l) => ({
    id: String(l),
    label: lvLabel(l),
    value: data?.library_studio[studioTab]?.[String(l)] ?? 0,
    active: level === l,
  }));

  return (
    <div className="manabi-glass manabi-studio relative" data-testid="media-analytics">
      <SceneBackdrop theme="media-fuji" />
      <VkOrnaments />
      <header className="cs-hero pb-4!">
        <nav aria-label="Breadcrumb" className="cs-eyebrow mb-2 flex items-center gap-1.5">
          <span>{t("nav.group.resources")}</span>
          <ChevronRight className="size-3" aria-hidden />
          <span aria-current="page">{t("mla.title")}</span>
        </nav>
        <h1 className="cs-title cs-hero-title flex items-center gap-3">
          <BarChart3 className="size-9 text-[var(--cs-accent)]" aria-hidden /> {t("mla.title")}
        </h1>
        <p className="cs-sub cs-hero-sub max-w-3xl">{t("mla.sub")}</p>
        {data?.last_updated && <p className="mt-1 text-xs text-[var(--cs-muted)]">{t("mla.updated", { date: df.format(new Date(data.last_updated)) })}</p>}
      </header>

      {(level !== null || group) && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm" aria-live="polite">
          <span className="text-[var(--cs-muted)]">{t("mla.filteredBy")}:</span>
          {level !== null && (
            <button type="button" className="cs-chip cs-chip-on" onClick={() => setFilter({ level: null })}>
              {lvLabel(level)} <X className="size-3" aria-hidden />
            </button>
          )}
          {group && (
            <button type="button" className="cs-chip cs-chip-on" lang="ja" onClick={() => setFilter({ group: null })}>
              {GROUP_JA[group]} <X className="size-3" aria-hidden />
            </button>
          )}
          <button type="button" className="text-xs font-semibold text-[var(--cs-accent)] underline" onClick={() => setFilter({ level: null, group: null })}>
            {t("mla.clear")}
          </button>
        </div>
      )}

      {error ? (
        <div className="cs-card cs-empty" role="alert">
          <CircleAlert className="mx-auto mb-2 size-5 text-amber-600" aria-hidden />
          {t("mla.error")}
        </div>
      ) : (
        <>
          <section className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile icon={Database} label={t("mla.resources")} value={data ? nf.format(data.total_resources) : null} />
            <Tile icon={FileText} label={t("mla.questions")} value={data ? nf.format(data.total_questions) : null} />
            <Tile
              icon={BarChart3}
              label={t("mla.levels")}
              value={data ? (data.levels_covered.length ? data.levels_covered.map((l) => `N${l}`).join(" · ") : "—") : null}
            />
            <Tile icon={Layers} label={t("mla.categories")} value={data ? t("mla.nCategories", { n: data.categories_covered }) : null} />
          </section>

          <div className="mb-4 grid gap-4 lg:grid-cols-2">
            <ChartCard title={t("mla.byLevel")} hint={t("mla.filterHint")} rows={levelRows} loading={!data} total={data?.total_questions ?? 0} onPick={(id) => setFilter({ level: level === Number(id) ? null : Number(id) })} nf={nf} />
            <ChartCard title={t("mla.byGroup")} hint={t("mla.filterHint")} rows={groupRows} loading={!data} total={groupRows.reduce((a, r) => a + r.value, 0)} onPick={(id) => setFilter({ group: group === id ? null : id })} nf={nf} ja />
          </div>

          <section className="cs-card mb-4 p-4 sm:p-5" aria-labelledby="mla-studio">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 id="mla-studio" className="cs-h2 flex items-center gap-2">
                <Library className="size-5 text-[var(--cs-accent)]" aria-hidden /> {t("mla.studioTitle")}
              </h2>
              <div role="tablist" aria-label={t("mla.studioTitle")} className="flex gap-1">
                {STUDIO.map((s) => (
                  <button key={s} type="button" role="tab" aria-selected={studioTab === s} className={cn("cs-chip", studioTab === s && "cs-chip-on")} onClick={() => setStudioTab(s)}>
                    <span lang="ja" className="font-serif-jp">
                      {STUDIO_ICON[s]}
                    </span>{" "}
                    {t(k(`mla.tab.${s}`))}
                  </button>
                ))}
              </div>
            </div>
            <BarList rows={studioRows} total={studioRows.reduce((a, r) => a + r.value, 0)} loading={!data} onPick={(id) => setFilter({ level: level === Number(id) ? null : Number(id) })} nf={nf} />
          </section>

          <section className="cs-card p-4 sm:p-5" aria-labelledby="mla-list">
            <h2 id="mla-list" className="cs-h2 mb-3">
              {level ? t("mla.levelList", { level }) : level === 0 ? t("mla.noLevelList") : t("mla.list")} {data && <span className="text-sm font-normal text-[var(--cs-muted)]">({data.resources.length})</span>}
            </h2>
            {!data ? (
              <Skeleton className="h-32 w-full" />
            ) : data.resources.length === 0 ? (
              <p className="cs-empty">{level !== null || group ? t("mla.emptyFiltered") : t("mla.empty")}</p>
            ) : (
              <ul className="grid gap-2 md:grid-cols-2">
                {data.resources.map((r) => (
                  <li key={r.record_id} className="flex items-start gap-3 rounded-xl border border-[var(--cs-border)] p-3" data-testid="mla-resource">
                    <span className="cs-level-tag mt-0.5" title={r.jlpt_level ? undefined : t("mla.noLevelHint")}>
                      {r.jlpt_level ? `N${r.jlpt_level}` : "—"}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-[var(--cs-title)]" title={r.title}>
                        {r.title}
                      </p>
                      <p className="text-xs text-[var(--cs-muted)]">
                        {r.kind === "collection" ? t("mla.collection") : t("mla.file")} ·{" "}
                        <span lang="ja">{r.learning_groups.map((g) => GROUP_JA[g]).join("、")}</span> · {t("mla.q", { n: nf.format(r.question_total) })}
                        {r.source_note && ` · ${r.source_note}`}
                      </p>
                    </div>
                    {r.in_learning_center && r.material_id ? (
                      <Link href={`/practice/materials/${r.material_id}`} className="cs-icon-btn" aria-label={`${t("mla.open")}: ${r.title}`} title={t("mla.open")}>
                        <ArrowRight className="size-4" aria-hidden />
                      </Link>
                    ) : (
                      <span className="text-[0.68rem] text-[var(--cs-muted)]">{t("mla.notInLC")}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function Tile({ icon: Icon, label, value }: { icon: typeof Database; label: string; value: string | null }) {
  return (
    <div className="cs-stat">
      <span className="flex items-center gap-2">
        <span className="cs-icon">
          <Icon className="size-4" aria-hidden />
        </span>
        <span className="cs-stat-label">{label}</span>
      </span>
      {value === null ? <Skeleton className="h-7 w-24" /> : <span className="cs-stat-value text-[1.55rem]!">{value}</span>}
    </div>
  );
}

type Row = { id: string; label: string; value: number; sub?: number; active: boolean };

function ChartCard({
  title,
  hint,
  rows,
  loading,
  total,
  onPick,
  nf,
  ja,
}: {
  title: string;
  hint: string;
  rows: Row[];
  loading: boolean;
  total: number;
  onPick: (id: string) => void;
  nf: Intl.NumberFormat;
  ja?: boolean;
}) {
  return (
    <section className="cs-card p-4 sm:p-5" aria-label={title}>
      <h2 className="cs-h2">{title}</h2>
      <p className="mb-3 text-xs text-[var(--cs-muted)]">{hint}</p>
      <BarList rows={rows} total={total} loading={loading} onPick={onPick} nf={nf} ja={ja} />
    </section>
  );
}

/** Diagram batang horizontal satu hue. Tiap batang = tombol (fokus keyboard, tooltip, aria-pressed). */
function BarList({ rows, total, loading, onPick, nf, ja }: { rows: Row[]; total: number; loading: boolean; onPick: (id: string) => void; nf: Intl.NumberFormat; ja?: boolean }) {
  const { t } = useI18n();
  const [table, setTable] = useState(false);
  if (loading) return <Skeleton className="h-40 w-full" />;
  const max = Math.max(1, ...rows.map((r) => r.value));
  const pct = (v: number) => (total ? Math.round((v / total) * 1000) / 10 : 0);
  return (
    <div>
      {table ? (
        <table className="cs-table w-full text-sm">
          <thead>
            <tr>
              <th>{t("mla.colItem")}</th>
              {rows.some((r) => r.sub !== undefined) && <th className="text-right!">{t("mla.colResources")}</th>}
              <th className="text-right!">{t("mla.colQuestions")}</th>
              <th className="text-right!">{t("mla.colShare")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td lang={ja ? "ja" : undefined}>{r.label}</td>
                {r.sub !== undefined && <td className="text-right tabular-nums">{nf.format(r.sub)}</td>}
                <td className="text-right tabular-nums">{nf.format(r.value)}</td>
                <td className="text-right tabular-nums">{pct(r.value)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <ul className="space-y-1.5">
          {rows.map((r) => {
            const label = t("mla.barLabel", { label: r.label, n: nf.format(r.value), p: pct(r.value) });
            return (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => onPick(r.id)}
                  aria-pressed={r.active}
                  aria-label={label}
                  title={label}
                  className={cn(
                    "group grid w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left text-sm transition-colors hover:bg-[var(--cs-soft)] focus-visible:ring-2 focus-visible:ring-[#a94b3f]/40 focus-visible:outline-none",
                    ja ? "grid-cols-[minmax(6rem,12.5rem)_minmax(0,1fr)_auto]" : "grid-cols-[minmax(3rem,5rem)_minmax(0,1fr)_auto]",
                    r.active && "bg-[var(--cs-soft)]",
                  )}
                >
                  <span lang={ja ? "ja" : undefined} className={cn("truncate text-[var(--cs-title)]", r.active && "font-bold")}>
                    {r.label}
                  </span>
                  <span className="relative h-3 rounded-full bg-[var(--cs-soft)]" aria-hidden>
                    <span
                      className={cn("absolute inset-y-0 left-0 rounded-full transition-[width] duration-500", r.active ? "bg-[#8f3a30]" : "bg-[#c0675a] group-hover:bg-[#a94b3f]")}
                      style={{ width: `${r.value ? Math.max(2, (r.value / max) * 100) : 0}%` }}
                    />
                  </span>
                  <span className="min-w-[6.5rem] text-right text-xs tabular-nums text-[var(--cs-text)]">
                    <b>{nf.format(r.value)}</b> <span className="text-[var(--cs-muted)]">· {pct(r.value)}%</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <button type="button" className="mt-2 text-xs font-semibold text-[var(--cs-accent)] underline-offset-2 hover:underline" aria-pressed={table} onClick={() => setTable((v) => !v)}>
        {t("mla.table")}
      </button>
    </div>
  );
}
