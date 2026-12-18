"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  CloudUpload,
  FolderCog,
  Info,
  Layers,
  ListChecks,
  PencilLine,
  RefreshCw,
  Rocket,
  ScanSearch,
  Search,
  Headphones,
} from "lucide-react";
import { VkOrnaments } from "@/components/cards/vk-dashboard";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { JLPT_CATEGORIES, STAGES, studioListSchema, type StudioItem, type StudioList } from "@/lib/content-studio-schemas";
import { useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";
import { cn } from "@/lib/utils";
import { ImportPanel } from "./import-panel";
import { ProcessingQueue, PublishTab, ReviewTab } from "./pipeline-tabs";
import { ItemTable } from "./studio-parts";

export { StageBadge, TypeIcon } from "./studio-parts";

const k = (s: string) => s as I18nKey;
const TABS = ["import", "queue", "review", "publish", "library"] as const;
type Tab = (typeof TABS)[number];
const TAB_ICON: Record<Tab, typeof CloudUpload> = {
  import: CloudUpload,
  queue: ListChecks,
  review: PencilLine,
  publish: Rocket,
  library: Layers,
};
export const QUEUE_STAGES = new Set(["uploaded", "processing", "failed"]);
export const PUBLISH_STAGES = new Set(["ready_to_publish", "unpublished"]);

/**
 * Content Studio (admin): satu-satunya pusat upload dan pemrosesan konten belajar.
 * Tab: Import & Process, Processing Queue, Review & Edit, Publish, Content Library (Admin).
 * Latar memakai ulang latar Question Bank (components/questions/question-bank.tsx: SceneBackdrop "fuji-koi" +
 * VkOrnaments). Semua angka dari API; tidak ada data contoh.
 */
export function ContentStudio() {
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const tab: Tab = (TABS as readonly string[]).includes(sp.get("tab") ?? "") ? (sp.get("tab") as Tab) : "import";
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<{ n: number; list: StudioList | null; error: string | null } | null>(null);

  useEffect(() => {
    let alive = true;
    api("/content-studio/items", studioListSchema)
      .then((list) => alive && setData({ n: reload, list, error: null }))
      .catch((e: unknown) => alive && setData({ n: reload, list: null, error: e instanceof Error ? e.message : "error" }));
    return () => {
      alive = false;
    };
  }, [reload]);

  const refresh = useCallback(() => setReload((x) => x + 1), []);
  const list = data?.list ?? null;
  const items = useMemo(() => list?.items ?? [], [list]);
  // Selama ada yang diproses, baca ulang status dari backend berkala (bukan progres palsu)
  const active = items.some((i) => i.stage === "processing");
  useEffect(() => {
    if (!active) return;
    const id = setInterval(refresh, 10000);
    return () => clearInterval(id);
  }, [active, refresh]);

  const by = list?.summary.by_stage ?? {};
  const count: Record<Tab, number> = {
    import: 0,
    queue: (by.uploaded ?? 0) + (by.processing ?? 0) + (by.failed ?? 0),
    review: by.needs_review ?? 0,
    publish: (list?.items ?? []).filter((i) => PUBLISH_STAGES.has(i.stage) && !i.question_bank_id).length,
    library: list?.summary.total ?? 0,
  };
  const go = (next: Tab) => router.replace(next === "import" ? pathname : `${pathname}?tab=${next}`, { scroll: false });

  return (
    <div className="manabi-glass manabi-studio relative" data-testid="content-studio">
      {/* Latar Question Bank yang asli (dipakai ulang, bukan tiruan) */}
      <SceneBackdrop theme="fuji-koi" />
      <VkOrnaments />

      <header className="cs-hero">
        <p className="cs-eyebrow">{t("nav.group.resources")}</p>
        <h1 className="cs-title cs-hero-title">{t("cs.title")}</h1>
        <p className="cs-sub cs-hero-sub">{t("cs2.heroSub")}</p>
        <nav className="cs-tabs" role="tablist" aria-label={t("cs.title")}>
          {TABS.map((x) => {
            const Icon = TAB_ICON[x];
            return (
              <button
                key={x}
                type="button"
                role="tab"
                aria-selected={tab === x}
                className={cn("cs-tab", tab === x && "cs-tab-on")}
                onClick={() => go(x)}
                data-testid={`cs-tab-${x}`}
              >
                <Icon className="size-4" aria-hidden />
                {t(k(`cs2.tab.${x}`))}
                {x !== "import" && x !== "library" && count[x] > 0 && <span className="cs-tab-badge">{count[x]}</span>}
              </button>
            );
          })}
        </nav>
      </header>

      <div className="space-y-5" role="tabpanel">
        {data?.error && (
          <div role="alert" className="cs-card cs-empty">
            <AlertTriangle className="mx-auto mb-2 size-6 text-[var(--cs-accent)]" aria-hidden />
            <p className="font-semibold">{t("cs.loadError")}</p>
            <p className="mt-1 text-xs">{data.error}</p>
            <button type="button" className="cs-ghost mx-auto mt-3" onClick={refresh}>
              {t("cs.retry")}
            </button>
          </div>
        )}

        {tab === "import" && (
          <>
            <ImportPanel onImported={refresh} />
            <HowItWorks />
            <RecentImports items={list ? items.slice(0, 6) : null} onAll={() => go("library")} />
          </>
        )}
        {tab === "queue" && <ProcessingQueue items={list ? items.filter((i) => QUEUE_STAGES.has(i.stage)) : null} onChange={refresh} />}
        {tab === "review" && <ReviewTab items={list ? items.filter((i) => i.stage === "needs_review") : null} />}
        {tab === "publish" && <PublishTab items={list ? items.filter((i) => PUBLISH_STAGES.has(i.stage)) : null} onChange={refresh} />}
        {tab === "library" && <ContentLibrary list={list} onRefresh={refresh} loading={data?.n !== reload} />}
      </div>
      <p className="mt-6 pb-4 text-center text-[11px] text-[var(--cs-muted)]">MANABI · Resources Studio</p>
    </div>
  );
}

function HowItWorks() {
  const { t } = useI18n();
  const steps = [
    { icon: CloudUpload, title: t("cs2.how.upload"), body: t("cs2.how.uploadBody") },
    { icon: ScanSearch, title: t("cs2.how.extract"), body: t("cs2.how.extractBody") },
    { icon: ClipboardCheck, title: t("cs2.how.review"), body: t("cs2.how.reviewBody") },
    { icon: Rocket, title: t("cs2.how.publish"), body: t("cs2.how.publishBody") },
  ];
  return (
    <section aria-labelledby="cs-how" className="cs-card p-5" data-testid="cs-how">
      <h2 id="cs-how" className="cs-h2 mb-4 flex items-center gap-2">
        <Info className="size-5 text-[var(--cs-accent)]" aria-hidden /> {t("cs2.how.title")}
      </h2>
      <ol className="grid gap-4 md:grid-cols-4">
        {steps.map((s, i) => (
          <li key={s.title} className="relative flex items-start gap-3">
            <span className="cs-step-icon">
              <s.icon className="size-5" aria-hidden />
            </span>
            <span className="min-w-0">
              <b className="block text-sm text-[var(--cs-title)]">
                {i + 1}. {s.title}
              </b>
              <span className="block text-xs leading-relaxed text-[var(--cs-muted)]">{s.body}</span>
            </span>
            {i < steps.length - 1 && <ArrowRight className="absolute top-3 -right-3 hidden size-4 text-[var(--cs-muted)] md:block" aria-hidden />}
          </li>
        ))}
      </ol>
    </section>
  );
}

function RecentImports({ items, onAll }: { items: StudioItem[] | null; onAll: () => void }) {
  const { t } = useI18n();
  return (
    <section aria-labelledby="cs-recent" className="cs-card p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="cs-recent" className="cs-h2 flex items-center gap-2">
          <Layers className="size-5 text-[var(--cs-accent)]" aria-hidden /> {t("cs2.recent")}
        </h2>
        <button type="button" className="inline-flex items-center gap-1 text-sm font-semibold text-[var(--cs-accent)] hover:underline" onClick={onAll}>
          {t("cs2.viewAll")} <ArrowRight className="size-4" aria-hidden />
        </button>
      </div>
      {items === null ? (
        <div className="space-y-2" aria-busy>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-12 rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <p className="cs-empty" data-testid="cs-empty">
          {t("cs.empty")}
        </p>
      ) : (
        <ItemTable items={items} />
      )}
      <p className="mt-4 text-[11px] leading-relaxed text-[var(--cs-muted)]">{t("cs.rules")}</p>
    </section>
  );
}

function ContentLibrary({ list, onRefresh, loading }: { list: StudioList | null; onRefresh: () => void; loading: boolean }) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [stage, setStage] = useState("");
  const [type, setType] = useState("");
  const [category, setCategory] = useState("");
  const [level, setLevel] = useState("");

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (list?.items ?? []).filter(
      (i) =>
        (!q || i.title.toLowerCase().includes(q) || (i.folder_path ?? "").toLowerCase().includes(q) || (i.source_note ?? "").toLowerCase().includes(q)) &&
        (!stage || i.stage === stage) &&
        (!type || (type === "package" ? i.is_package : i.file_type === type)) &&
        (!category || i.target_categories.includes(category) || (i.category_counts[category] ?? 0) > 0 || i.category === category) &&
        (!level || (level === "unassigned" ? !i.jlpt_level : i.jlpt_level === Number(level))),
    );
  }, [list, query, stage, type, category, level]);
  const filtered = Boolean(query || stage || type || category || level);

  return (
    <section aria-labelledby="cs-lib-title" className="cs-card p-4 sm:p-5" data-testid="cs-library">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="cs-lib-title" className="cs-h2">
            {t("cs2.tab.library")}
          </h2>
          <p className="text-xs text-[var(--cs-muted)]">{t("cs2.libraryHint")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/resources/content-studio/choukai" className="cs-ghost" data-testid="cs-choukai-link">
            <Headphones className="size-4" aria-hidden /> Choukai 聴解
          </Link>
          <Link href="/resources/content-studio/files" className="cs-ghost" data-testid="cs-file-manager">
            <FolderCog className="size-4" aria-hidden /> {t("cs2.fileManager")}
          </Link>
          <button type="button" className="cs-ghost" onClick={onRefresh} aria-label={t("cs.refresh")}>
            <RefreshCw className={cn("size-4", loading && "animate-spin")} aria-hidden /> {t("cs.refresh")}
          </button>
        </div>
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
          {JLPT_CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>
              {c.ja} {t(k(`cs.category.${c.id}`))}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect aria-label={t("cs.filter.level")} value={level} onChange={(e) => setLevel(e.target.value)}>
          <option value="">{t("cs.filter.allLevels")}</option>
          {[5, 4, 3, 2, 1].map((l) => (
            <option key={l} value={l}>
              N{l}
            </option>
          ))}
          <option value="unassigned">{t("cs.unassigned")}</option>
        </NativeSelect>
      </div>
      {list === null ? (
        <div className="space-y-2" aria-busy>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-14 rounded-xl" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <div className="cs-empty" data-testid="cs-empty">
          <p className="font-semibold">{filtered ? t("cs.emptyFilter") : t("cs.empty")}</p>
        </div>
      ) : (
        <ItemTable items={shown} />
      )}
      {list && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-[var(--cs-muted)]">
          <CheckCircle2 className="size-3.5" aria-hidden /> {t("cs2.libraryCount", { n: shown.length, total: list.summary.total })}
        </p>
      )}
    </section>
  );
}
