"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { BookOpenCheck, FileText, Film, FolderCog, Headphones, ImageIcon, Library, Search } from "lucide-react";
import { useAuth } from "@/components/auth/auth-provider";
import { VkOrnaments } from "@/components/cards/vk-dashboard";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { JLPT_CATEGORIES, JLPT_LEVELS } from "@/lib/content-studio-schemas";
import { INTL_LOCALE, useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";
import { libraryOutSchema, type LibraryCard, type LibraryOut } from "@/lib/media-schemas";
import { cn } from "@/lib/utils";

const k = (s: string) => s as I18nKey;
const TYPE_ICON: Record<string, typeof FileText> = { pdf: FileText, document: FileText, audio: Headphones, video: Film, image: ImageIcon };

/**
 * Media Library: katalog INFORMASI materi yang sudah diterbitkan, dikelompokkan JLPT N5-N1.
 * Level berasal dari pilihan admin di Content Studio (tidak dipilih ulang di sini, tidak ditebak dari nama file).
 * Tidak ada upload, proses, review, publish, maupun isi soal. Soal hanya dibuka di Learning Center.
 */
export function JlptLibrary() {
  const { t } = useI18n();
  const { user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const lvParam = Number(sp.get("level"));
  const level = [1, 2, 3, 4, 5].includes(lvParam) ? lvParam : null;
  const [data, setData] = useState<LibraryOut | null>(null);
  const [error, setError] = useState(false);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");

  // Tautan lama Media Library (?folder= / ?asset=) milik pengelola file: admin diarahkan ke File Manager
  useEffect(() => {
    if (user?.role === "admin" && (sp.get("folder") || sp.get("asset"))) {
      router.replace(`/resources/content-studio/files?${sp.toString()}`);
    }
  }, [user, sp, router]);

  useEffect(() => {
    let alive = true;
    api("/media/library", libraryOutSchema)
      .then((x) => alive && setData(x))
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, []);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.items ?? []).filter(
      (c) =>
        (level === null || c.jlpt_level === level) &&
        (!cat || (c.category_counts[cat] ?? 0) > 0) &&
        (!needle || c.title.toLowerCase().includes(needle) || (c.source_note ?? "").toLowerCase().includes(needle)),
    );
  }, [data, level, cat, q]);
  const counts = Object.fromEntries((data?.levels ?? []).map((l) => [l.level, l.count]));
  const total = data?.items.length ?? 0;
  const setLevel = (lv: number | null) => router.replace(lv ? `${pathname}?level=${lv}` : pathname, { scroll: false });

  return (
    <div className="manabi-glass manabi-studio relative" data-testid="jlpt-library">
      <SceneBackdrop theme="media-fuji" />
      <VkOrnaments />
      <header className="cs-hero">
        <p className="cs-eyebrow">{t("nav.group.resources")}</p>
        <h1 className="cs-title cs-hero-title">
          {t("ml2.title")}{" "}
          <span lang="ja" className="font-serif-jp text-lg font-normal text-[var(--cs-accent)]">
            教材ライブラリ
          </span>
        </h1>
        <p className="cs-sub cs-hero-sub">{t("ml2.sub")}</p>
        <nav className="cs-tabs" aria-label={t("ml2.levels")}>
          <button type="button" className={cn("cs-tab", level === null && "cs-tab-on")} aria-pressed={level === null} onClick={() => setLevel(null)}>
            <Library className="size-4" aria-hidden /> {t("ml2.all")}
            {total > 0 && <span className="cs-tab-badge">{total}</span>}
          </button>
          {JLPT_LEVELS.map((lv) => (
            <button
              key={lv}
              type="button"
              className={cn("cs-tab", level === lv && "cs-tab-on")}
              aria-pressed={level === lv}
              onClick={() => setLevel(lv)}
              data-testid={`ml-level-N${lv}`}
            >
              JLPT N{lv}
              {(counts[lv] ?? 0) > 0 && <span className="cs-tab-badge">{counts[lv]}</span>}
            </button>
          ))}
        </nav>
      </header>

      <section className="cs-card p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[var(--cs-muted)]" aria-hidden />
              <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("ml2.search")} aria-label={t("ml2.search")} className="h-9 w-64 rounded-full pl-9" />
            </div>
            <div className="flex flex-wrap gap-1" role="group" aria-label={t("cs.filter.category")}>
              <button type="button" aria-pressed={!cat} onClick={() => setCat("")} className={cn("cs-chip", !cat && "cs-chip-on")}>
                {t("ml2.allCategories")}
              </button>
              {JLPT_CATEGORIES.map((c) => (
                <button key={c.id} type="button" aria-pressed={cat === c.id} onClick={() => setCat(cat === c.id ? "" : c.id)} className={cn("cs-chip", cat === c.id && "cs-chip-on")}>
                  <span lang="ja">{c.ja}</span> {t(k(`cs.category.${c.id}`))}
                </button>
              ))}
            </div>
          </div>
          {user?.role === "admin" && (
            <Link href="/resources/content-studio" className="cs-ghost" data-testid="ml-open-studio">
              <FolderCog className="size-4" aria-hidden /> {t("ml2.manage")}
            </Link>
          )}
        </div>

        {error ? (
          <p role="alert" className="cs-empty">
            {t("ml2.error")}
          </p>
        ) : data === null ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" aria-busy>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-56 rounded-2xl" />
            ))}
          </div>
        ) : shown.length === 0 ? (
          <p className="cs-empty" data-testid="ml-empty">
            {total === 0 ? t("ml2.empty") : level ? t("ml2.emptyLevel", { level }) : t("ml2.noMatch")}
          </p>
        ) : (
          <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {shown.map((c) => (
              <LibraryCardView key={c.material_id} c={c} />
            ))}
          </ul>
        )}
        <p className="mt-4 text-[11px] leading-relaxed text-[var(--cs-muted)]">{t("ml2.rule")}</p>
      </section>
    </div>
  );
}

function LibraryCardView({ c }: { c: LibraryCard }) {
  const { t, locale } = useI18n();
  const dateFmt = new Intl.DateTimeFormat(INTL_LOCALE[locale], { dateStyle: "medium" });
  return (
    <li className="cs-lib-card" data-testid="ml-card">
      <div className="flex items-start justify-between gap-3">
        <span className="cs-level-tag text-sm!">N{c.jlpt_level}</span>
        <span className="flex gap-1">
          {c.asset_types.map((x) => {
            const Icon = TYPE_ICON[x] ?? FileText;
            return (
              <span key={x} className="cs-icon size-8!" title={t(k(`cs.type.${x}`))}>
                {x === "pdf" ? <b className="text-[10px]">PDF</b> : <Icon className="size-4" aria-hidden />}
              </span>
            );
          })}
        </span>
      </div>
      <h3 className="mt-3 line-clamp-2 font-serif text-lg font-semibold text-[var(--cs-title)]" title={c.title}>
        {c.title}
      </h3>
      <p className="mt-0.5 text-xs text-[var(--cs-muted)]">
        {[c.source_note, c.folder_path, t("ml2.files", { n: c.file_count }), c.published_at ? t("ml2.publishedOn", { date: dateFmt.format(new Date(c.published_at)) }) : null]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {c.description && <p className="mt-2 line-clamp-2 text-sm text-[var(--cs-text)]">{c.description}</p>}

      <div className="mt-3 flex items-baseline gap-2">
        <span className="text-2xl font-bold text-[var(--cs-title)] tabular-nums">{c.question_total}</span>
        <span className="text-xs text-[var(--cs-muted)]">{t("ml2.questions")}</span>
      </div>
      <ul className="mt-2 grid grid-cols-5 gap-1.5" aria-label={t("ml2.perCategory")}>
        {JLPT_CATEGORIES.map((cat) => {
          const n = c.category_counts[cat.id] ?? 0;
          return (
            <li key={cat.id} className={cn("cs-lib-cat", n === 0 && "opacity-45")} title={t(k(`cs.category.${cat.id}`))}>
              <span lang="ja" className="font-serif-jp text-xs font-bold">
                {cat.ja}
              </span>
              <span className="text-sm font-semibold tabular-nums">{n}</span>
            </li>
          );
        })}
      </ul>
      {c.question_total > 0 && c.sections.length > 0 && (
        <ul className="mt-3 space-y-1 border-t border-[var(--cs-border)] pt-2 text-[11px] text-[var(--cs-muted)]" aria-label={t("ml2.sections")}>
          {c.sections.map((s) => (
            <li key={s.code} className="flex justify-between gap-2">
              <span lang="ja" className="truncate" title={s.label_en}>
                {s.label_ja}
              </span>
              <span className="tabular-nums">{s.count}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-auto pt-4">
        <Link href={`/practice/materials/${c.material_id}`} className="cs-primary w-full" data-testid="ml-study">
          <BookOpenCheck className="size-4" aria-hidden /> {c.views.length ? t("ml2.study") : t("ml2.open")}
        </Link>
      </div>
    </li>
  );
}
