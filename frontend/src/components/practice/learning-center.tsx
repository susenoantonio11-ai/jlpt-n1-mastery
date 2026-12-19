"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ArrowRight,
  BarChart3,
  Bookmark,
  BookOpen,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Clock,
  FileText,
  GraduationCap,
  Headphones,
  History,
  Info,
  Layers,
  ListChecks,
  ListOrdered,
  Loader2,
  Play,
  RefreshCw,
  Search,
  SearchX,
  Settings2,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Video,
} from "lucide-react";
import {
  Breadcrumb,
  CheckTile,
  EmptyState,
  FilterChip,
  ModeCard,
  NumberStepper,
  PageHero,
  PageTabs,
  Panel,
  SectionTitle,
  SegmentedControl,
  SkeletonBlock,
  StatTile,
  ToggleOption,
} from "@/components/manabi";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { ApiError, api } from "@/lib/api";
import { I18nProvider, INTL_LOCALE, useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";
import { localizeTitle } from "@/lib/i18n/server-text";
import { availabilitySchema, practiceCountSchema, sessionBriefSchema, type Availability, type SessionBrief } from "@/lib/practice-schemas";
import { bankSummarySchema, type BankSummary } from "@/lib/question-schemas";
import { catalogCountSchema, catalogSessionSchema, learningCatalogSchema, type LearningCatalog } from "@/lib/question-bank-schemas";
import { cn } from "@/lib/utils";

/**
 * Learning Center terpadu (/practice): Learning Mode, Learning Setup, dan Learning Materials dalam satu halaman.
 *
 * Satu sumber state: mode, level JLPT, kategori, jumlah soal, materi terpilih, opsi AI dan adaptif. Chip kategori di
 * panel materi dan Learning Category di Learning Setup memakai state `cats` yang sama. Daftar materi hanya berisi
 * materi yang ditransfer dari Question Bank dan published (GET /learning-materials/catalog), dan Start Learning
 * memakai mesin sesi Practice yang sama lewat POST /learning-materials/session. Tidak ada mesin soal baru.
 */
const CATS = [
  { id: "kanji", ja: "漢字" },
  { id: "vocabulary", ja: "語彙" },
  { id: "grammar", ja: "文法" },
  { id: "reading", ja: "読解" },
  { id: "listening", ja: "聴解" },
] as const;
type Cat = (typeof CATS)[number]["id"];
const ALL_CATS = CATS.map((c) => c.id) as Cat[];
const CAT_JA = Object.fromEntries(CATS.map((c) => [c.id, c.ja])) as Record<Cat, string>;
const MODES = [
  { id: "learning", icon: BookOpen },
  { id: "random", icon: Shuffle },
  { id: "review", icon: RefreshCw },
  { id: "bookmark", icon: Bookmark },
] as const;
type Mode = (typeof MODES)[number]["id"];
const LEVELS = [5, 4, 3, 2, 1] as const;
const DIFFS = [1, 2, 3, 4, 5] as const;
/** Batas jumlah soal per sesi (sama dengan Learning Center sebelumnya, backend menerima sampai 200). */
const MAX_COUNT = 100;
const DEFAULT_COUNT = 20;
const LEVEL_KEY = "manabi.lc.level";
const HISTORY_LIMIT = 3;
const k = (s: string) => s as I18nKey;
const pct = (a: number, b: number) => (b ? Math.round((a * 100) / b) : 0);
type Tf = (key: I18nKey, vars?: Record<string, string | number>) => string;
const qText = (t: Tf, n: number, f: (n: number) => string) => (n === 1 ? t("lc.questionOne") : t("lc.questions", { n: f(n) }));

export function LearningCenter() {
  return (
    <I18nProvider>
      <LearningCenterInner />
    </I18nProvider>
  );
}

function parseCats(sp: URLSearchParams): Cat[] {
  const raw = [...(sp.get("cats") ?? "").split(","), sp.get("category") ?? ""].filter(Boolean);
  const out = ALL_CATS.filter((c) => raw.includes(c));
  return out.length ? out : ALL_CATS;
}

function LearningCenterInner() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const sp = useSearchParams();
  const nf = useMemo(() => new Intl.NumberFormat(INTL_LOCALE[locale]), [locale]);
  const fmt = useCallback((n: number) => nf.format(n), [nf]);
  const dateFmt = useMemo(() => new Intl.DateTimeFormat(INTL_LOCALE[locale], { dateStyle: "medium" }), [locale]);

  // ---------------------------------------------------------------- state (satu sumber kebenaran)
  const urlLevel = Number(sp.get("level"));
  const explicitLevel = useRef(urlLevel >= 1 && urlLevel <= 5);
  const [mode, setMode] = useState<Mode>(() => (MODES.some((m) => m.id === sp.get("mode")) ? (sp.get("mode") as Mode) : "learning"));
  const [level, setLevelState] = useState<number>(() => (urlLevel >= 1 && urlLevel <= 5 ? urlLevel : 1));
  const [cats, setCats] = useState<Cat[]>(() => parseCats(sp));
  const [count, setCount] = useState(() => Math.max(1, Math.min(MAX_COUNT, Number(sp.get("count")) || DEFAULT_COUNT)));
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [unverified, setUnverified] = useState(false);
  const [adaptive, setAdaptive] = useState(false);
  const [diff, setDiff] = useState<number[]>([]);
  const [fresh, setFresh] = useState(false);
  const [busy, setBusy] = useState(false);

  const setLevel = (l: number) => {
    explicitLevel.current = true;
    setSelected([]);
    setLevelState(l);
    window.localStorage.setItem(LEVEL_KEY, String(l));
  };

  // URL selalu mencerminkan Learning Setup (tautan bisa dibagikan, tombol kembali tetap benar)
  useEffect(() => {
    const next = new URLSearchParams();
    if (mode !== "learning") next.set("mode", mode);
    next.set("level", String(level));
    if (cats.length !== ALL_CATS.length) next.set("cats", cats.join(","));
    if (count !== DEFAULT_COUNT) next.set("count", String(count));
    const qs = next.toString();
    if (qs !== window.location.search.replace(/^\?/, "")) window.history.replaceState(null, "", `/practice?${qs}`);
  }, [mode, level, cats, count]);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(query.trim()), 250);
    return () => clearTimeout(id);
  }, [query]);

  // ---------------------------------------------------------------- data: katalog materi
  const [reload, setReload] = useState(0);
  const catalogUrl = useMemo(() => {
    const p = new URLSearchParams({ level: String(level) });
    if (debounced) p.set("q", debounced);
    if (unverified) p.set("include_unverified_keys", "true");
    return `/learning-materials/catalog?${p}`;
  }, [level, debounced, unverified]);
  const [catalog, setCatalog] = useState<{ url: string; data: LearningCatalog | null; error: boolean } | null>(null);
  useEffect(() => {
    let alive = true;
    api(catalogUrl, learningCatalogSchema)
      .then((data) => {
        if (!alive) return;
        setCatalog({ url: catalogUrl, data, error: false });
        // Tanpa level di URL: pakai level terakhir di perangkat ini, atau level dengan materi terbanyak bila N1 kosong
        if (!explicitLevel.current) {
          explicitLevel.current = true;
          const saved = Number(window.localStorage.getItem(LEVEL_KEY));
          const here = data.levels.find((l) => l.level === data.level)?.materials ?? 0;
          const best = [...data.levels].sort((a, b) => b.materials - a.materials || a.level - b.level)[0];
          const target = saved >= 1 && saved <= 5 ? saved : !here && best && best.materials > 0 ? best.level : data.level;
          if (target !== data.level) setLevelState(target);
        }
      })
      .catch(() => alive && setCatalog((c) => ({ url: catalogUrl, data: c?.data ?? null, error: true })));
    return () => {
      alive = false;
    };
  }, [catalogUrl, reload]);
  const data = catalog?.data ?? null;
  const catalogLoading = catalog?.url !== catalogUrl;

  const visible = useMemo(
    () => (data?.level === level ? data.materials : []).filter((m) => cats.some((c) => (m.category_counts[c] ?? 0) > 0)),
    [data, level, cats],
  );
  const validSelected = useMemo(() => selected.filter((id) => visible.some((m) => m.id === id)), [selected, visible]);
  // Materi untuk sesi: yang dipilih, atau hasil pencarian yang tampil, atau (kosong) semua materi level ini
  const materialIds = validSelected.length ? validSelected : debounced ? visible.map((m) => m.id) : [];

  // ---------------------------------------------------------------- data: jumlah soal cocok (server)
  const countKey = JSON.stringify({
    level,
    categories: cats,
    mode,
    material_ids: materialIds,
    include_unverified_keys: unverified,
    difficulty: diff,
  });
  const [pool, setPool] = useState<{ key: string; n: number | null } | null>(null);
  useEffect(() => {
    if (!cats.length) return;
    const id = setTimeout(() => {
      api("/learning-materials/session/count", catalogCountSchema, { method: "POST", body: JSON.parse(countKey) })
        .then((r) => setPool({ key: countKey, n: r.matching }))
        .catch(() => setPool({ key: countKey, n: null }));
    }, 200);
    return () => clearTimeout(id);
  }, [countKey, cats.length, reload]);
  const poolReady = pool?.key === countKey;
  const matching = cats.length ? (poolReady ? pool.n : undefined) : 0;

  // ---------------------------------------------------------------- data: progres (API yang sama seperti sebelumnya)
  const [avail, setAvail] = useState<Availability | null>(null);
  const [bank, setBank] = useState<BankSummary | null>(null);
  const [reviewCount, setReviewCount] = useState<number | null>(null);
  const [history, setHistory] = useState<SessionBrief[] | null>(null);
  useEffect(() => {
    api(`/practice/availability?include_unverified_keys=${unverified}`, availabilitySchema)
      .then(setAvail)
      .catch(() => setAvail(null));
    api("/practice/count", practiceCountSchema, {
      method: "POST",
      body: { mode: "review", count: 1, filters: { include_unverified_keys: unverified } },
    })
      .then((r) => setReviewCount(r.matching))
      .catch(() => setReviewCount(null));
  }, [unverified]);
  useEffect(() => {
    api("/practice/sessions?limit=20", sessionBriefSchema.array())
      .then((r) => setHistory(r.filter((s) => s.mode !== "mock" && s.mode !== "exam")))
      .catch(() => setHistory([]));
    api("/questions/bank-summary", bankSummarySchema)
      .then(setBank)
      .catch(() => setBank(null));
  }, []);

  // ---------------------------------------------------------------- aksi
  const toggleCat = (c: Cat) => {
    setCats((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : ALL_CATS.filter((x) => x === c || prev.includes(x))));
  };
  const toggleMaterial = (id: string) => setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const maxCount = matching ? Math.min(MAX_COUNT, matching) : MAX_COUNT;
  const canStart = cats.length > 0 && visible.length > 0 && !!matching && !busy;

  async function start() {
    if (!canStart) return;
    setBusy(true);
    let navigating = false;
    try {
      const s = await api("/learning-materials/session", catalogSessionSchema, {
        method: "POST",
        body: {
          level,
          categories: cats,
          mode,
          count: Math.min(count, MAX_COUNT),
          material_ids: materialIds,
          include_unverified_keys: unverified,
          recommend: adaptive,
          difficulty: diff,
          restart: fresh,
        },
      });
      if (s.resumed) toast(t("lc.resumed"));
      navigating = true;
      router.push(`/practice/session/${s.session_id}`);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : t("lc.startError"));
    } finally {
      if (!navigating) setBusy(false);
      else setTimeout(() => setBusy(false), 8000);
    }
  }

  // ---------------------------------------------------------------- teks ringkasan
  const levelInfo = (l: number) => data?.levels.find((x) => x.level === l);
  const catText = cats.length === ALL_CATS.length ? t("lc.all") : cats.map((c) => CAT_JA[c]).join("・");
  const summary =
    validSelected.length > 0
      ? t("lc.summarySelected", { sel: fmt(validSelected.length), n: fmt(visible.length), level: `N${level}`, cats: catText })
      : t("lc.summary", { n: fmt(visible.length), level: `N${level}`, cats: catText });
  const poolText = !cats.length
    ? t("lc.noCatTitle")
    : matching === undefined
      ? t("lc.poolLoading")
      : matching === null
        ? t("lc.poolError")
        : matching === 0
          ? t(mode === "review" ? "lc.poolNone_review" : mode === "bookmark" ? "lc.poolNone_bookmark" : "lc.poolNone")
          : t("lc.pool", { n: fmt(matching), count: fmt(Math.min(count, matching)) });
  const catMaterials = data?.level === level ? data.category_materials : undefined;
  const levelTotal = data?.level === level ? (levelInfo(level)?.materials ?? 0) : 0;

  return (
    <div className="md-scope relative overflow-x-clip pb-6" data-testid="practice-page">
      <SceneBackdrop theme="learning-fuji" />

      <div className="space-y-4">
        <Breadcrumb homeLabel={t("lc.home")} items={[{ label: t("lc.group") }, { label: t("practice.title") }]} />
        <PageHero icon={GraduationCap} title={t("practice.title")} titleJa={t("practice.titleJa")} subtitle={t("lc.subtitle")} />
        <PageTabs
          label={t("lc.tabsLabel")}
          items={[
            { href: "/practice", label: t("lc.tabStudy"), icon: BookOpen, active: true },
            { href: "/practice/choukai", label: t("lc.tabChoukai"), icon: Headphones, testId: "choukai-entry" },
            { href: "/cards", label: t("lc.tabCards"), icon: Layers, testId: "cards-entry" },
            { href: "/exam", label: t("lc.tabExam"), icon: FileText, testId: "to-exam-center" },
          ]}
        />
      </div>

      {/* Learning Mode */}
      <section aria-labelledby="lc-mode" className="mt-6">
        <SectionTitle id="lc-mode" icon={ListChecks} title={t("lc.modeTitle")} ja={t("lc.modeTitleJa")} className="mb-3.5" />
        <div className="md-mode-grid" role="radiogroup" aria-labelledby="lc-mode">
          {MODES.map((m) => (
            <ModeCard
              key={m.id}
              icon={m.icon}
              title={t(k(`lc.mode_${m.id}`))}
              description={t(k(`lc.modeDesc_${m.id}`))}
              checked={mode === m.id}
              onSelect={() => setMode(m.id)}
              testId={`lc-mode-${m.id}`}
            />
          ))}
        </div>
      </section>

      {/* Learning Setup (kiri) + Learning Materials (kanan) */}
      <div className="mt-5 grid items-stretch gap-5 xl:grid-cols-[minmax(300px,0.92fr)_minmax(0,2fr)]">
        <Panel icon={SlidersHorizontal} title={t("lc.setupTitle")} description={t("lc.setupDesc")} titleId="lc-setup" data-testid="learning-setup">
          <div className="md-field-gap">
            <div>
              <p className="md-label mb-2" id="lc-level">
                {t("lc.level")}
              </p>
              <SegmentedControl
                label={t("lc.level")}
                value={level}
                onChange={setLevel}
                testIdPrefix="lm-level-"
                options={LEVELS.map((l) => {
                  const info = levelInfo(l);
                  return {
                    value: l,
                    label: `N${l}`,
                    hint: info ? t("lc.levelHint", { n: l, m: fmt(info.materials), q: fmt(info.questions) }) : undefined,
                  };
                })}
              />
            </div>

            <fieldset>
              <legend className="md-label">{t("lc.category")}</legend>
              <p className="md-hint mb-2">{t("lc.categoryDesc")}</p>
              <div className="md-check-grid">
                {CATS.map((c) => (
                  <CheckTile
                    key={c.id}
                    checked={cats.includes(c.id)}
                    onToggle={() => toggleCat(c.id)}
                    ja={c.ja}
                    label={t(k(`lc.cat_${c.id}`))}
                    meta={data?.level === level ? t("lc.catCount", { n: fmt(data.categories[c.id] ?? 0) }) : undefined}
                    testId={`lm-cat-${c.id}`}
                  />
                ))}
              </div>
            </fieldset>

            <div>
              <p className="md-label">{t("lc.count")}</p>
              <p className="md-hint mb-2">{t("lc.countDesc")}</p>
              <NumberStepper
                value={count}
                min={1}
                max={maxCount}
                onChange={setCount}
                label={t("lc.count")}
                decLabel={t("lc.dec")}
                incLabel={t("lc.inc")}
                describedBy="lc-count-hint"
              />
              <p id="lc-count-hint" className={cn("md-hint mt-1.5", matching && matching < count && "font-medium text-[var(--md-accent)]")}>
                {matching && matching < count ? t("lc.countLess", { n: fmt(matching) }) : t("lc.countHint", { max: fmt(maxCount) })}
              </p>
            </div>

            <details className="md-disclosure" data-testid="lc-advanced">
              <summary>
                <Settings2 className="size-[18px] text-[var(--md-accent)]" aria-hidden />
                {t("lc.advanced")}
                {(diff.length > 0 || fresh) && <span className="md-badge is-accent">{diff.length + (fresh ? 1 : 0)}</span>}
                <ChevronRight className="md-disclosure-chevron size-4" aria-hidden />
              </summary>
              <div className="md-disclosure-body space-y-4">
                <fieldset>
                  <legend className="md-label mt-3 text-sm">{t("lc.difficulty")}</legend>
                  <div className="md-seg mt-2">
                    {DIFFS.map((d) => (
                      <button
                        key={d}
                        type="button"
                        className="md-seg-btn h-9!"
                        aria-pressed={diff.includes(d)}
                        aria-label={t("lc.diffAria", { n: d })}
                        onClick={() => setDiff((p) => (p.includes(d) ? p.filter((x) => x !== d) : [...p, d].sort()))}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                  <p className="md-hint mt-1.5">{t("lc.difficultyHint")}</p>
                </fieldset>
                <label className="flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 accent-[#b3202e]"
                    checked={fresh}
                    disabled={mode !== "learning"}
                    onChange={(e) => setFresh(e.target.checked)}
                  />
                  <span>
                    <span className="block text-sm font-semibold text-[var(--md-ink)]">{t("lc.fresh")}</span>
                    <span className="md-hint block">{t("lc.freshHint")}</span>
                  </span>
                </label>
              </div>
            </details>
          </div>
        </Panel>

        <Panel
          icon={Layers}
          display
          title={t("lc.materialsTitle")}
          description={t("lc.materialsDesc")}
          titleId="lm-title"
          className="flex flex-col"
          data-testid="learning-materials"
          action={
            <div className="md-search">
              <Search className="size-4" aria-hidden />
              <input
                type="search"
                value={query}
                maxLength={120}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("lc.search")}
                aria-label={t("lc.searchLabel")}
                data-testid="lm-search"
              />
            </div>
          }
        >
          <div className="md-chips mb-4" role="group" aria-label={t("lc.filtersLabel")}>
            <FilterChip
              pressed={cats.length === ALL_CATS.length}
              onClick={() => setCats(ALL_CATS)}
              count={catMaterials ? fmt(levelTotal) : undefined}
              testId="lm-chip-all"
            >
              {t("lc.all")}
            </FilterChip>
            {CATS.map((c) => (
              <FilterChip
                key={c.id}
                lang="ja"
                pressed={cats.length < ALL_CATS.length && cats.includes(c.id)}
                onClick={() => (cats.length === ALL_CATS.length ? setCats([c.id]) : toggleCat(c.id))}
                count={catMaterials ? fmt(catMaterials[c.id] ?? 0) : undefined}
                testId={`lm-chip-${c.id}`}
              >
                {c.ja}
              </FilterChip>
            ))}
          </div>

          <div className="min-h-[13rem] flex-1">
            {catalog?.error && !data ? (
              <EmptyState icon={CircleAlert} title={t("lc.loadError")} role="alert">
                <button type="button" className="md-btn-ghost" onClick={() => setReload((x) => x + 1)}>
                  <RefreshCw className="size-4" aria-hidden /> {t("lc.retry")}
                </button>
              </EmptyState>
            ) : !data || (catalogLoading && data.level !== level) ? (
              <div className="md-list" aria-busy="true">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="flex items-center gap-3 border-b border-[var(--md-border-soft)] p-3 last:border-0">
                    <SkeletonBlock className="size-11 rounded-[10px]" />
                    <div className="flex-1 space-y-2">
                      <SkeletonBlock className="h-4 w-2/3" />
                      <SkeletonBlock className="h-3 w-1/3" />
                    </div>
                  </div>
                ))}
              </div>
            ) : !cats.length ? (
              <EmptyState icon={ListChecks} title={t("lc.noCatTitle")}>
                {t("lc.noCatBody")}
              </EmptyState>
            ) : visible.length === 0 ? (
              debounced ? (
                <EmptyState icon={SearchX} title={t("lc.noSearchTitle", { q: debounced })}>
                  <p>{t("lc.noSearchBody")}</p>
                  <button type="button" className="md-btn-ghost mt-1" onClick={() => setQuery("")}>
                    {t("lc.clearSearch")}
                  </button>
                </EmptyState>
              ) : levelTotal === 0 ? (
                <EmptyState icon={Layers} title={t("lc.emptyTitle", { level })}>
                  {t("lc.emptyBody")}
                </EmptyState>
              ) : (
                <EmptyState icon={Layers} title={t("lc.noMatchTitle")}>
                  {t("lc.noMatchBody")}
                </EmptyState>
              )
            ) : (
              <ul className={cn("md-list", catalogLoading && "opacity-60")} aria-label={t("lc.listLabel")} data-testid="lm-list">
                {visible.map((m) => {
                  const on = validSelected.includes(m.id);
                  const shown = cats.filter((c) => (m.category_counts[c] ?? 0) > 0);
                  const n = shown.reduce((a, c) => a + (m.category_counts[c] ?? 0), 0);
                  const Icon = m.file_type === "audio" ? Headphones : m.file_type === "video" ? Video : FileText;
                  return (
                    <li key={m.id} className="md-row" data-selected={on} data-testid="lm-material">
                      <button type="button" className="md-row-main" aria-pressed={on} onClick={() => toggleMaterial(m.id)}>
                        <span className="md-file" aria-hidden>
                          {m.file_type === "pdf" ? "PDF" : <Icon className="size-5" />}
                          {on && (
                            <span className="md-file-sel">
                              <CircleCheck className="size-3" strokeWidth={3} />
                            </span>
                          )}
                        </span>
                        <span className="min-w-0">
                          <span lang="ja" className="md-row-title" title={m.title}>
                            {m.title}
                          </span>
                          <span className="md-row-meta">
                            <span className="md-level">N{m.jlpt_level ?? level}</span>
                            <span>{t(k(`lc.source_${m.kind === "collection" ? "collection" : (m.source ?? "document")}`))}</span>
                            {m.published_at && (
                              <>
                                <span className="md-dot" aria-hidden />
                                <span>{dateFmt.format(new Date(m.published_at))}</span>
                              </>
                            )}
                            {m.folder_path && (
                              <>
                                <span className="md-dot" aria-hidden />
                                <span className="max-w-[14rem] truncate">{m.folder_path}</span>
                              </>
                            )}
                          </span>
                        </span>
                        <span className="md-row-count">
                          <ListOrdered className="size-4 text-[var(--md-muted)]" aria-hidden />
                          {qText(t, n, fmt)}
                        </span>
                        <span className="md-row-tags">
                          {shown.map((c) => (
                            <span key={c} lang="ja" className="md-tag" title={qText(t, m.category_counts[c] ?? 0, fmt)}>
                              {CAT_JA[c]}
                            </span>
                          ))}
                        </span>
                      </button>
                      {m.kind !== "collection" && (
                        <Link href={`/practice/materials/${m.id}`} className="md-row-open" aria-label={t("lc.open", { title: m.title })}>
                          <ChevronRight className="size-5" aria-hidden />
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {cats.includes("listening") && data?.level === level && !(data.categories.listening ?? 0) && (
              <p className="md-hint mt-3 flex flex-wrap items-center gap-x-2" data-testid="listening-hint">
                <Headphones className="size-3.5" aria-hidden /> {t("lc.listening")}
                <Link href="/practice/choukai" className="font-semibold text-[var(--md-accent)] underline-offset-2 hover:underline">
                  {t("lc.openChoukai")}
                </Link>
              </p>
            )}
          </div>

          <div className="mt-5 flex flex-col gap-3 border-t border-[var(--md-border-soft)] pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 text-sm" aria-live="polite">
              <p className="flex items-start gap-2 text-[var(--md-text)]" data-testid="lm-count">
                <Info className="mt-0.5 size-4 shrink-0 text-[var(--md-muted)]" aria-hidden />
                <span>
                  {summary}
                  {validSelected.length > 0 && (
                    <button type="button" className="ml-2 font-semibold text-[var(--md-accent)] hover:underline" onClick={() => setSelected([])}>
                      {t("lc.clearSelection")}
                    </button>
                  )}
                </span>
              </p>
              <p className={cn("mt-0.5 pl-6 text-xs", matching === 0 || matching === null ? "text-[var(--md-accent)]" : "text-[var(--md-muted)]")} data-testid="practice-pool">
                {poolText}
              </p>
            </div>
            <button type="button" className="md-btn-primary shrink-0" disabled={!canStart} onClick={() => void start()} data-testid="lm-start">
              {busy ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Play className="size-5" aria-hidden />}
              {busy ? t("lc.starting") : t("lc.start")}
              {!busy && <ArrowRight className="size-5" aria-hidden />}
            </button>
          </div>
        </Panel>
      </div>

      {/* Opsi sesi: berlaku untuk daftar materi, hitungan soal dan Start Learning */}
      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <ToggleOption
          icon={Sparkles}
          title={t("lc.aiTitle")}
          badge={t("lc.aiBadge")}
          checked={unverified}
          onChange={setUnverified}
          testId="lc-ai"
          description={
            <>
              {t("lc.aiDesc")}
              {avail ? ` ${t("lc.aiCount", { n: fmt(avail.unverified_keys) })}` : ""}
            </>
          }
        />
        <ToggleOption
          icon={BarChart3}
          title={t("lc.adaptiveTitle")}
          badge={t("lc.adaptiveBadge")}
          checked={adaptive}
          onChange={setAdaptive}
          testId="lc-adaptive"
          description={t("lc.adaptiveDesc")}
        />
      </div>

      {/* Progres dan riwayat (data yang sama dengan Learning Center sebelumnya) */}
      <section aria-labelledby="lc-progress" className="mt-9">
        <SectionTitle id="lc-progress" icon={BarChart3} title={t("lc.progressTitle")} ja={t("lc.progressJa")} className="mb-3.5" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
          <StatTile icon={Layers} label={t("lc.statTotal")} hint={t("lc.statTotalHint")} value={avail ? fmt(avail.total) : null} />
          <StatTile
            icon={CircleCheck}
            label={t("lc.statDone")}
            value={bank ? fmt(bank.answered_questions) : null}
            percent={bank ? pct(bank.answered_questions, bank.total_questions) : null}
          />
          <StatTile
            icon={Clock}
            label={t("lc.statReview")}
            value={reviewCount !== null ? fmt(reviewCount) : null}
            percent={avail && reviewCount !== null ? pct(reviewCount, avail.total) : null}
          />
          <StatTile
            icon={Bookmark}
            label={t("lc.statBookmark")}
            value={avail ? fmt(avail.bookmarked) : null}
            footer={
              <Link href="/practice?mode=bookmark" className="font-semibold text-[var(--md-accent)] underline-offset-4 hover:underline">
                {t("lc.statBookmarkLink")}
              </Link>
            }
          />
        </div>

        <Panel icon={History} title={t("lc.historyTitle")} titleId="lc-history" className="mt-4 p-4! sm:p-5!">
          {history === null ? (
            <SkeletonBlock className="h-16 w-full" />
          ) : history.length === 0 ? (
            <p className="md-hint text-sm">{t("lc.historyEmpty")}</p>
          ) : (
            <ul className="grid gap-2 lg:grid-cols-3" data-testid="session-history">
              {history.slice(0, HISTORY_LIMIT).map((s) => (
                <HistoryRow key={s.id} s={s} />
              ))}
            </ul>
          )}
        </Panel>
      </section>
    </div>
  );
}

function HistoryRow({ s }: { s: SessionBrief }) {
  const { t, locale } = useI18n();
  const Icon = MODES.find((m) => m.id === s.mode)?.icon ?? BookOpen;
  const score = s.correct_count !== null && s.total_questions ? pct(s.correct_count, s.total_questions) : null;
  const date = new Intl.DateTimeFormat(INTL_LOCALE[locale], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(
    new Date(s.started_at),
  );
  return (
    <li className="min-w-0">
      <Link
        href={`/practice/session/${s.id}`}
        className="flex items-center gap-3 rounded-xl border border-[var(--md-border)] bg-[var(--md-field)] px-3 py-2.5 transition-colors hover:border-[var(--md-accent-border)] hover:bg-[var(--md-hover)]"
      >
        <span className="md-option-icon size-9! rounded-[10px]!" aria-hidden>
          <Icon className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-[var(--md-ink)]">{localizeTitle(s.title)}</span>
          <span className="block truncate text-xs text-[var(--md-muted)]">
            {date} · {t("lc.historyQuestions", { a: s.answered, b: s.total_questions })}
          </span>
        </span>
        <span className={cn("md-badge", s.status === "in_progress" ? "is-accent" : "is-success")}>{t(k(`practice.status_${s.status}`))}</span>
        {score !== null && <span className="w-9 text-right text-sm font-bold text-[var(--md-success)] tabular-nums">{score}%</span>}
      </Link>
    </li>
  );
}
