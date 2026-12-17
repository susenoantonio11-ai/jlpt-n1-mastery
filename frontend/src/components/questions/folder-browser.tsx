"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import {
  AlertCircle,
  BookOpenText,
  Bookmark,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleCheck,
  Clock,
  FileText,
  FileUp,
  Filter,
  Folder,
  FolderOpen,
  FolderPlus,
  Headphones,
  LayoutGrid,
  Layers,
  List,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  ShieldQuestion,
  Trash2,
  Languages,
  PenLine,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { BrushLine } from "@/components/cards/vk-dashboard";
import { api } from "@/lib/api";
import {
  bankSummarySchema,
  SECTION_INFO,
  SECTIONS,
  type BankFolder,
  type BankSummary,
  type Section,
} from "@/lib/question-schemas";
import { cn } from "@/lib/utils";
import { INTL_LOCALE, useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";

/** Nilai `folder` di URL untuk soal tanpa folder. */
export const UNFILED = "none";

const SORTS = {
  recent: "Terbaru",
  name: "Nama A–Z",
  count: "Jumlah soal",
  progress: "Progress",
} as const;
type SortKey = keyof typeof SORTS;

const SECTION_STYLE: Record<
  Section,
  { icon: typeof Languages; chip: string; bar: string }
> = {
  mojigoi: {
    icon: Languages,
    chip: "bg-[#fde3e6] text-[#c62835] dark:bg-[#c62835]/20 dark:text-[#ff8c95]",
    bar: "bg-[#3b6fe0]",
  },
  bunpou: {
    icon: PenLine,
    chip: "bg-[#e1ecfd] text-[#2f62c9] dark:bg-[#2f62c9]/25 dark:text-[#9dbcff]",
    bar: "bg-[#f08a1c]",
  },
  dokkai: {
    icon: BookOpenText,
    chip: "bg-[#dff3e6] text-[#1f8a4c] dark:bg-[#1f8a4c]/25 dark:text-[#86dba8]",
    bar: "bg-[#22a35a]",
  },
  choukai: {
    icon: Headphones,
    chip: "bg-[#ece4fb] text-[#6b45c6] dark:bg-[#6b45c6]/25 dark:text-[#c3aaff]",
    bar: "bg-[#3b6fe0]",
  },
};

const fmt = (n: number) => n.toLocaleString("id-ID");
const pct = (done: number, total: number) =>
  total ? Math.round((done * 100) / total) : 0;
const levelLabel = (l: number | null) => (l ? `N${l}` : null);
const folderKey = (f: BankFolder) => f.id ?? UNFILED;

function formatDate(iso: string, intl: string) {
  return new Intl.DateTimeFormat(intl, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function FolderBrowser() {
  const { t: tx } = useI18n();
  const { t: tr, locale } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const selected = params.get("folder");

  const [data, setData] = useState<BankSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortKey>("recent");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [showFilter, setShowFilter] = useState(false);
  const [level, setLevel] = useState("");
  const [hideEmpty, setHideEmpty] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [editing, setEditing] = useState<BankFolder | "new" | null>(null);
  const [deleting, setDeleting] = useState<BankFolder | null>(null);
  const detailRef = useRef<HTMLElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api("/questions/bank-summary", bankSummarySchema));
    } catch (e) {
      setError(e instanceof Error ? e.message : "");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- muat ringkasan saat halaman dibuka
    void load();
  }, [load]);

  const select = useCallback(
    (key: string | null) => {
      const next = new URLSearchParams(params.toString());
      if (key) next.set("folder", key);
      else next.delete("folder");
      router.replace(`${pathname}${next.size ? `?${next}` : ""}`, {
        scroll: false,
      });
      setCollapsed(false);
      if (key)
        requestAnimationFrame(() =>
          detailRef.current?.scrollIntoView({
            behavior: "smooth",
            block: "nearest",
          }),
        );
    },
    [params, pathname, router],
  );

  const all = useMemo(() => {
    if (!data) return [];
    // "Belum dikelompokkan" hanya muncul kalau memang ada soal tanpa folder
    return data.unfiled.question_count > 0
      ? [...data.folders, { ...data.unfiled, name: tx("qb.unfiled"), path: tx("qb.unfiled") }]
      : data.folders;
  }, [data, tx]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = all.filter(
      (f) =>
        (!q ||
          `${f.path} ${levelLabel(f.jlpt_level) ?? ""}`
            .toLowerCase()
            .includes(q)) &&
        (!level ||
          (level === "mixed"
            ? f.jlpt_level === null
            : String(f.jlpt_level) === level)) &&
        (!hideEmpty || f.question_count > 0),
    );
    const prog = (f: BankFolder) => pct(f.answered_count, f.question_count);
    const sorted = [...list];
    if (sort === "name")
      sorted.sort((a, b) => a.path.localeCompare(b.path, "id"));
    if (sort === "count")
      sorted.sort((a, b) => b.question_count - a.question_count);
    if (sort === "progress") sorted.sort((a, b) => prog(b) - prog(a));
    if (sort === "recent")
      sorted.sort((a, b) =>
        (b.updated_at ?? "").localeCompare(a.updated_at ?? ""),
      );
    return sorted;
  }, [all, search, level, hideEmpty, sort]);

  const current = all.find((f) => folderKey(f) === selected) ?? null;
  const filterCount = (level ? 1 : 0) + (hideEmpty ? 1 : 0);

  return (
    <>
      {/* Hero gaya Kosakata & Kanji */}
      <header className="flex flex-col gap-4 pt-16 pb-6 sm:pt-20 lg:flex-row lg:items-end lg:justify-between lg:pt-[clamp(4rem,7vw,6.5rem)]">
        <div>
          <div className="flex items-center gap-4">
            <span
              aria-hidden
              className="vk-red grid size-16 shrink-0 place-items-center rounded-2xl text-white sm:size-[76px]"
            >
              <FolderOpen className="size-8 sm:size-9" />
            </span>
            <div className="vk-hero-shadow min-w-0">
              <h1 className="font-serif text-3xl leading-tight font-semibold text-[#2a1a22] sm:text-[42px] dark:text-white">
                {tr("hero.questions.title")}
              </h1>
              <p
                lang={locale === "ja" ? "en" : "ja"}
                data-testid="qb-title-ja"
                className="flex items-center gap-3 text-[#a3172a] dark:text-[#ffb3b9]"
              >
                <span className="font-serif-jp text-lg tracking-[0.12em] sm:text-xl">
                  {tr("hero.questions.sub")}
                </span>
                <BrushLine className="h-3 w-24 sm:w-32" />
              </p>
            </div>
          </div>
          <p className="vk-hero-shadow mt-3 max-w-2xl text-sm font-medium text-[#3a2a30] dark:text-white/85">
            {tr("hero.questions.desc")}
          </p>
        </div>
        <div className="text-foreground flex flex-wrap gap-2">
          <Button
            variant="outline"
            asChild
            className="h-11 rounded-full border bg-white/90 px-5 font-semibold text-[#a3172a] shadow-sm hover:bg-white dark:bg-white/10 dark:text-[#ffb3b9]"
          >
            <Link
              href={current?.id ? `/import?folder=${current.id}` : "/import"}
            >
              <FileUp /> {tx("qb.import_dokumen")}
            </Link>
          </Button>
          <Button
            onClick={() => setEditing("new")}
            className="vk-red h-11 rounded-full border-transparent px-5 font-semibold"
          >
            <Plus /> {tx("qb.folder_baru")}
          </Button>
        </div>
      </header>

      <section
        aria-label={tx("qb.ringkasan")}
        className="mb-4 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4"
      >
        <Stat
          icon={<Folder className="size-6" strokeWidth={1.8} />}
          label={tx("qb.total_folder")}
          value={data ? fmt(data.total_folders) : null}
        />
        <Stat
          icon={<Layers className="size-6" strokeWidth={1.8} />}
          label={tx("qb.total_soal")}
          value={data ? fmt(data.total_questions) : null}
        />
        <Stat
          icon={<CircleCheck className="size-6" strokeWidth={1.8} />}
          label={tx("qb.selesai_dikerjakan")}
          value={data ? fmt(data.answered_questions) : null}
          extra={
            data ? pct(data.answered_questions, data.total_questions) : null
          }
        />
        <Stat
          icon={<Bookmark className="size-6" strokeWidth={1.8} />}
          label={tx("qb.bookmark")}
          value={data ? fmt(data.bookmarked_questions) : null}
        />
      </section>

      <div className="mb-3 flex flex-col gap-2 md:flex-row">
        <div className="relative flex-1">
          <Search className="text-muted-foreground absolute top-1/2 left-4 size-4 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tx("qb.cari_folder_tipe_soal_atau")}
            className="bg-card h-11 rounded-full pl-10"
            aria-label={tx("qb.cari_folder")}
            maxLength={100}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <NativeSelect
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            aria-label={tx("qb.urutkan_folder")}
            className="h-11 w-40 rounded-full"
          >
            {Object.keys(SORTS).map((v) => (
              <option key={v} value={v}>
                {tr(`qb.sort.${v}` as I18nKey)}
              </option>
            ))}
          </NativeSelect>
          <Button
            variant={showFilter || filterCount ? "secondary" : "outline"}
            className="h-11 rounded-full px-5"
            onClick={() => setShowFilter((s) => !s)}
            aria-expanded={showFilter}
          >
            <Filter /> {tx("qb.filter")}{filterCount ? ` (${filterCount})` : ""}
          </Button>
          <div
            className="bg-card flex h-11 items-center gap-0.5 rounded-full border p-1"
            role="group"
            aria-label={tx("qb.tampilan")}
          >
            <Button
              size="icon-sm"
              variant={view === "grid" ? "default" : "ghost"}
              className={cn("rounded-full", view === "grid" && "vk-red")}
              aria-label={tx("qb.gridView")}
              aria-pressed={view === "grid"}
              onClick={() => setView("grid")}
            >
              <LayoutGrid />
            </Button>
            <Button
              size="icon-sm"
              variant={view === "list" ? "default" : "ghost"}
              className={cn("rounded-full", view === "list" && "vk-red")}
              aria-label={tx("qb.tampilan_daftar")}
              aria-pressed={view === "list"}
              onClick={() => setView("list")}
            >
              <List />
            </Button>
          </div>
        </div>
      </div>

      {showFilter && (
        <div className="bg-card mb-3 flex flex-wrap items-end gap-4 rounded-2xl border p-4">
          <div className="space-y-1">
            <Label htmlFor="qb-level" className="text-xs">
              {tx("qb.level_jlpt_folder")}
            </Label>
            <NativeSelect
              id="qb-level"
              value={level}
              onChange={(e) => setLevel(e.target.value)}
              className="w-44"
            >
              <option value="">{tx("qb.semua_level")}</option>
              {[1, 2, 3, 4, 5].map((l) => (
                <option key={l} value={String(l)}>
                  N{l}
                </option>
              ))}
              <option value="mixed">{tx("qb.campuran_belum_diisi")}</option>
            </NativeSelect>
          </div>
          <label className="flex h-9 items-center gap-2 text-sm">
            <Switch
              checked={hideEmpty}
              onCheckedChange={setHideEmpty}
              aria-label={tx("qb.sembunyikan_folder_kosong")}
            />
            {tx("qb.sembunyikan_folder_kosong")}
          </label>
          <Button variant="link" size="sm" asChild className="ml-auto">
            <Link href="/questions?view=all">
              {tx("qb.filter_lanjutan_di_semua_soal")}
            </Link>
          </Button>
        </div>
      )}

      {search.trim() && (
        <p className="text-muted-foreground mb-2 text-sm">
          {tx("qb.mencari_isi_soal")}{" "}
          <Link
            className="text-primary font-medium underline-offset-2 hover:underline"
            href={`/questions?view=all&q=${encodeURIComponent(search.trim())}`}
          >
            {tx("qb.cari")}{search.trim()}{tx("qb.di_semua_soal")}
          </Link>
        </p>
      )}

      {error !== null && (
        <Alert variant="destructive" className="bg-card mb-4">
          <AlertCircle />
          <AlertTitle>{tx("qb.gagal_memuat_question_bank")}</AlertTitle>
          <AlertDescription>
            {error}
            <Button
              size="sm"
              variant="outline"
              className="mt-2"
              onClick={() => void load()}
            >
              {tx("qb.coba_lagi")}
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <section
        aria-labelledby="qb-folders-title"
        className="bg-card rounded-3xl border p-4 sm:p-6"
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <h2
            id="qb-folders-title"
            className="flex items-center gap-2 text-lg font-bold text-[#a3172a] sm:text-xl dark:text-[#ffb3b9]"
          >
            <List className="size-5" aria-hidden /> {tx("qb.daftar_folder")}
            <span
              lang="ja"
              className="text-muted-foreground text-xs font-medium sm:text-sm"
            >
              (フォルダ一覧)
            </span>
          </h2>
          <Link
            href="/questions?view=all"
            className="flex shrink-0 items-center gap-1.5 rounded-full border bg-white/90 px-3.5 py-2 text-xs font-semibold text-[#a3172a] shadow-sm hover:bg-white sm:text-sm dark:bg-white/10 dark:text-[#ffb3b9]"
          >
            {tx("qb.lihat_semua_soal")} <ChevronRight className="size-4" aria-hidden />
          </Link>
        </div>

        {loading && !data ? (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-2xl" />
            ))}
          </div>
        ) : data && all.length === 0 ? (
          <Empty className="rounded-2xl border border-dashed bg-white/50 dark:bg-white/5">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FolderPlus />
              </EmptyMedia>
              <EmptyTitle>{tx("qb.belum_ada_folder_soal")}</EmptyTitle>
              <EmptyDescription>
                {tx("qb.buat_folder_lalu_import_dokumen")}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent className="flex-row justify-center">
              <Button onClick={() => setEditing("new")}>
                <Plus /> {tx("qb.folder_baru")}
              </Button>
              <Button variant="outline" asChild>
                <Link href="/import">
                  <FileUp /> {tx("qb.import_dokumen")}
                </Link>
              </Button>
            </EmptyContent>
          </Empty>
        ) : data && shown.length === 0 ? (
          <div className="text-muted-foreground rounded-2xl border border-dashed bg-white/50 p-6 text-center text-sm dark:bg-white/5">
            {tx("qb.tidak_ada_folder_yang_cocok")}
          </div>
        ) : (
          <ul
            className={cn(
              "grid gap-3",
              view === "grid" ? "md:grid-cols-2 xl:grid-cols-3" : "grid-cols-1",
            )}
            aria-live="polite"
          >
            {shown.map((f) => (
              <FolderCard
                key={folderKey(f)}
                f={f}
                view={view}
                active={folderKey(f) === selected}
                onOpen={() =>
                  select(folderKey(f) === selected ? null : folderKey(f))
                }
                onEdit={() => setEditing(f)}
                onDelete={() => setDeleting(f)}
              />
            ))}
          </ul>
        )}
      </section>

      {current && (
        <section
          ref={detailRef}
          aria-label={tx("qb.detail_folder_name", { name: current.name })}
          className="bg-card mt-4 scroll-mt-20 rounded-3xl border p-3 sm:p-5"
        >
          <FolderDetail
            f={current}
            collapsed={collapsed}
            onToggle={() => setCollapsed((c) => !c)}
          />
        </section>
      )}

      {data && data.needs_classification > 0 && !current && (
        <p className="bg-card mt-4 flex items-center gap-2 rounded-xl border px-3 py-2 text-sm">
          <ShieldQuestion className="size-4 shrink-0 text-[#b7791f]" />
          {fmt(data.needs_classification)} {tx("qb.soal_hasil_import_masih_perlu")}
        </p>
      )}

      <FolderDialog
        target={editing}
        onClose={() => setEditing(null)}
        onSaved={(id) => {
          setEditing(null);
          void load();
          if (id) select(id);
        }}
      />
      <DeleteDialog
        target={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={() => {
          setDeleting(null);
          if (deleting && folderKey(deleting) === selected) select(null);
          void load();
        }}
      />
    </>
  );
}

function Stat({
  icon,
  label,
  value,
  extra,
}: {
  icon: React.ReactNode;
  label: string;
  value: string | null;
  extra?: number | null;
}) {
  return (
    <article className="bg-card flex items-center gap-3 rounded-2xl border p-3.5 sm:gap-4 sm:p-5">
      <span
        className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/85 text-[#bd252d] shadow-sm sm:size-12 dark:bg-white/10 dark:text-[#ff8f99]"
        aria-hidden
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-muted-foreground truncate text-xs leading-tight sm:text-sm">
          {label}
        </p>
        {value === null ? (
          <Skeleton className="mt-1 h-7 w-16" />
        ) : (
          <p className="flex items-baseline justify-between gap-2 text-2xl font-semibold tabular-nums sm:text-[28px]">
            {value}
            {extra !== undefined && extra !== null && (
              <span className="text-sm font-semibold">{extra}%</span>
            )}
          </p>
        )}
        {extra !== undefined && extra !== null && (
          <div
            className="mt-1 h-1.5 rounded-full bg-[#f1e2dc] dark:bg-white/15"
            aria-hidden
          >
            <div
              className="h-full rounded-full bg-emerald-600/80"
              style={{ width: `${extra}%` }}
            />
          </div>
        )}
      </div>
    </article>
  );
}

function Ring({ value }: { value: number }) {
  const r = 11;
  const c = 2 * Math.PI * r;
  return (
    <span
      className="inline-flex items-center gap-1.5 text-sm font-semibold tabular-nums"
      aria-label={`Progress ${value}%`}
    >
      <svg viewBox="0 0 28 28" className="size-7 -rotate-90" aria-hidden>
        <circle
          cx="14"
          cy="14"
          r={r}
          fill="none"
          strokeWidth="3.5"
          className="stroke-black/10 dark:stroke-white/15"
        />
        <circle
          cx="14"
          cy="14"
          r={r}
          fill="none"
          strokeWidth="3.5"
          strokeLinecap="round"
          className="stroke-[#bd252d]"
          strokeDasharray={`${(value / 100) * c} ${c}`}
        />
      </svg>
      {value}%
    </span>
  );
}

function FolderCard({
  f,
  view,
  active,
  onOpen,
  onEdit,
  onDelete,
}: {
  f: BankFolder;
  view: "grid" | "list";
  active: boolean;
  onOpen: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t: tx } = useI18n();
  const progress = pct(f.answered_count, f.question_count);
  const lvl = levelLabel(f.jlpt_level);
  return (
    <li
      className={cn(
        "relative rounded-2xl border border-[#f1d6cb] bg-white/75 transition-shadow hover:shadow-md dark:border-white/10 dark:bg-white/5",
        active && "border-primary ring-primary/30 ring-2",
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-expanded={active}
        className="focus-visible:ring-ring flex w-full flex-col gap-2 rounded-2xl p-4 pr-12 text-left focus-visible:ring-2 focus-visible:outline-none"
      >
        <span className="flex min-w-0 items-center gap-3">
          {f.id ? (
            <Folder
              className="size-8 shrink-0 fill-[#ffc83d] text-[#e9a800]"
              aria-hidden
            />
          ) : (
            <Folder
              className="size-8 shrink-0 fill-[#d9dde5] text-[#9aa3b2]"
              aria-hidden
            />
          )}
          <span className="min-w-0">
            <span className="block truncate text-base font-bold">{f.name}</span>
            {f.path !== f.name && (
              <span className="text-muted-foreground block truncate text-xs">
                {f.path}
              </span>
            )}
          </span>
        </span>
        <span className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-sm">
            <FileText className="size-4 shrink-0" aria-hidden />
            {fmt(f.question_count)} {tx("qb.soal")}
            {lvl && (
              <Badge variant="outline" className="ml-1 border-current/30">
                {lvl}
              </Badge>
            )}
          </span>
          <Ring value={progress} />
        </span>
        {view === "list" && f.question_count > 0 && (
          <span className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs">
            {f.sections.map((s) => (
              <span key={s.key}>
                <span lang="ja">{SECTION_INFO[s.key].ja}</span> {fmt(s.total)}
              </span>
            ))}
            {f.unclassified_count > 0 && (
              <span>{tx("qb.perlu_diklasifikasikan")} {fmt(f.unclassified_count)}</span>
            )}
          </span>
        )}
      </button>
      {f.id && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="absolute top-3 right-3"
              aria-label={tx("qb.menu_folder_name", { name: f.name })}
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onOpen}>
              <FolderOpen /> {active ? tx("qb.tutup_detail") : tx("qb.buka")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onEdit}>
              <Pencil /> {tx("qb.ubah_nama_level")}
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href={`/resources/content-studio/files?folder=${f.id}`}>
                <Folder /> {tx("qb.buka_di_media_library")}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={onDelete}>
              <Trash2 /> {tx("qb.hapus_folder")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  );
}

function FolderDetail({
  f,
  collapsed,
  onToggle,
}: {
  f: BankFolder;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const { t: tx, locale } = useI18n();
  const key = folderKey(f);
  const types = f.sections.filter((s) => s.total > 0).length;
  return (
    <>
      <div className="flex items-start gap-3">
        <Folder
          className="mt-0.5 size-10 shrink-0 fill-[#ffc83d] text-[#e9a800]"
          aria-hidden
        />
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-center gap-2 text-xl font-bold">
            {f.name}
            {levelLabel(f.jlpt_level) && (
              <Badge variant="outline">{levelLabel(f.jlpt_level)}</Badge>
            )}
          </h2>
          <p className="text-muted-foreground mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <span className="inline-flex items-center gap-1">
              <FileText className="size-4" aria-hidden />{" "}
              {fmt(f.question_count)} {tx("qb.soal")}
            </span>
            <span className="inline-flex items-center gap-1">
              <Layers className="size-4" aria-hidden /> {types} {tx("qb.tipe_soal")}
            </span>
            <span className="inline-flex items-center gap-1">
              <Clock className="size-4" aria-hidden /> {tx("qb.terakhir_diperbarui")}{" "}
              {f.updated_at ? formatDate(f.updated_at, INTL_LOCALE[locale]) : tx("qb.noActivity")}
            </span>
          </p>
        </div>
        <Button
          variant="outline"
          size="icon"
          onClick={onToggle}
          aria-label={collapsed ? tx("qb.tampilkan_kategori") : tx("qb.sembunyikan_kategori")}
          aria-expanded={!collapsed}
        >
          {collapsed ? <ChevronDown /> : <ChevronUp />}
        </Button>
      </div>

      {!collapsed &&
        (f.question_count === 0 ? (
          <Empty className="mt-4 rounded-xl border border-dashed bg-white/40 dark:bg-white/5">
            <EmptyHeader>
              <EmptyTitle>{tx("qb.folder_ini_belum_berisi_soal")}</EmptyTitle>
              <EmptyDescription>
                {tx("qb.import_dokumen_soal_ke_folder")}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent className="flex-row justify-center">
              {f.id && (
                <Button asChild>
                  <Link href={`/import?folder=${f.id}`}>
                    <FileUp /> {tx("qb.import_ke_folder_ini")}
                  </Link>
                </Button>
              )}
              <Button variant="outline" asChild>
                <Link href="/questions/new">
                  <Plus /> {tx("qb.soal_baru")}
                </Link>
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <ul className="mt-4 space-y-2">
            {SECTIONS.map((sec) => {
              const s = f.sections.find((x) => x.key === sec) ?? {
                key: sec,
                total: 0,
                answered: 0,
              };
              const st = SECTION_STYLE[sec];
              const Icon = st.icon;
              const p = pct(s.answered, s.total);
              const info = SECTION_INFO[sec];
              return (
                <li key={sec}>
                  <Link
                    href={`/questions?folder=${key}&section=${sec}`}
                    className="focus-visible:ring-ring grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-xl border bg-white/75 px-3 py-2.5 transition-colors hover:bg-white focus-visible:ring-2 focus-visible:outline-none sm:grid-cols-[auto_minmax(0,1fr)_6rem_minmax(8rem,12rem)_3rem_auto] dark:bg-white/5 dark:hover:bg-white/10"
                  >
                    <span
                      className={cn(
                        "grid size-11 place-items-center rounded-xl",
                        st.chip,
                      )}
                      aria-hidden
                    >
                      <Icon className="size-5" />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate font-bold">
                        <span lang="ja">{info.ja}</span> ({info.name})
                      </span>
                      <span className="text-muted-foreground block truncate text-sm">
                        {tx(`common.sectionSub.${sec}` as I18nKey)}
                      </span>
                    </span>
                    <span className="text-right text-sm font-medium tabular-nums sm:text-left">
                      {fmt(s.total)} {tx("qb.soal")}
                    </span>
                    <span
                      className="col-span-2 col-start-2 flex items-center gap-2 sm:col-span-1 sm:col-start-auto"
                      aria-label={`Progress ${p}%`}
                    >
                      <span className="h-2 flex-1 rounded-full bg-black/10 dark:bg-white/15">
                        <span
                          className={cn("block h-full rounded-full", st.bar)}
                          style={{ width: `${p}%` }}
                        />
                      </span>
                      <span className="w-10 text-right text-sm tabular-nums sm:hidden">
                        {p}%
                      </span>
                    </span>
                    <span className="hidden text-right text-sm tabular-nums sm:block">
                      {p}%
                    </span>
                    <ChevronRight
                      className="text-muted-foreground row-start-1 hidden size-5 sm:col-start-6 sm:block"
                      aria-hidden
                    />
                  </Link>
                </li>
              );
            })}
            {f.unclassified_count > 0 && (
              <li>
                <Link
                  href={`/questions?folder=${key}&nc=1`}
                  className="focus-visible:ring-ring flex items-center gap-3 rounded-xl border border-dashed border-[#d69e2e]/60 bg-[#fff8e6]/85 px-3 py-2.5 hover:bg-[#fff8e6] focus-visible:ring-2 focus-visible:outline-none dark:bg-[#d69e2e]/10"
                >
                  <span
                    className="grid size-11 place-items-center rounded-xl bg-[#fdecc8] text-[#b7791f]"
                    aria-hidden
                  >
                    <ShieldQuestion className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold">
                      {tx("qb.perlu_diklasifikasikan")}
                    </span>
                    <span className="text-muted-foreground block text-sm">
                      {tx("qb.kategori_dari_ai_belum_yakin")}
                    </span>
                  </span>
                  <span className="text-sm font-medium tabular-nums">
                    {fmt(f.unclassified_count)} {tx("qb.soal")}
                  </span>
                  <ChevronRight
                    className="text-muted-foreground size-5"
                    aria-hidden
                  />
                </Link>
              </li>
            )}
          </ul>
        ))}
    </>
  );
}

const folderOut = z.object({ id: z.string() });

function FolderDialog({
  target,
  onClose,
  onSaved,
}: {
  target: BankFolder | "new" | null;
  onClose: () => void;
  onSaved: (id: string | null) => void;
}) {
  const { t: tx } = useI18n();
  const isNew = target === "new";
  const [name, setName] = useState("");
  const [level, setLevel] = useState("");
  const [saving, setSaving] = useState(false);
  const open = target !== null;

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- isi form saat dialog dibuka
    setName(isNew ? "" : (target?.name ?? ""));
    setLevel(isNew || !target?.jlpt_level ? "" : String(target.jlpt_level));
  }, [open, isNew, target]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    setSaving(true);
    try {
      const jlpt_level = level ? Number(level) : null;
      if (isNew) {
        const f = await api("/media/folders", folderOut, {
          method: "POST",
          body: { name: n, jlpt_level },
        });
        toast.success(tx("qb.folder_n_dibuat", { n }));
        onSaved(f.id);
      } else if (target && typeof target === "object" && target.id) {
        await api(`/media/folders/${target.id}`, folderOut, {
          method: "PATCH",
          body: { name: n, jlpt_level },
        });
        toast.success(tx("qb.folder_diperbarui"));
        onSaved(null);
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : tx("qb.gagal_menyimpan_folder"),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form onSubmit={save} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>
              {isNew ? tx("qb.buat_folder_baru") : tx("qb.ubah_folder")}
            </DialogTitle>
            <DialogDescription>
              {tx("qb.folder_ini_juga_muncul_di")}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="qb-folder-name">{tx("qb.nama_folder")}</Label>
            <Input
              id="qb-folder-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              required
              placeholder={tx("qb.contoh_n1_2015_desember")}
              autoFocus
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="qb-folder-level">{tx("qb.level_jlpt")}</Label>
            <NativeSelect
              id="qb-folder-level"
              value={level}
              onChange={(e) => setLevel(e.target.value)}
            >
              <option value="">{tx("qb.campuran_belum_diisi")}</option>
              {[1, 2, 3, 4, 5].map((l) => (
                <option key={l} value={String(l)}>
                  N{l}
                </option>
              ))}
            </NativeSelect>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {tx("qb.batal")}
            </Button>
            <Button type="submit" disabled={saving || !name.trim()}>
              {isNew ? tx("qb.buat_folder") : tx("qb.simpan")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({
  target,
  onClose,
  onDeleted,
}: {
  target: BankFolder | null;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { t: tx } = useI18n();
  const [busy, setBusy] = useState(false);
  async function remove() {
    if (!target?.id) return;
    setBusy(true);
    try {
      await api(`/media/folders/${target.id}`, null, { method: "DELETE" });
      toast.success(tx("qb.folder_name_dihapus", { name: target.name }));
      onDeleted();
    } catch (err) {
      // Server menolak folder yang masih berisi soal, dokumen, file, atau subfolder (409)
      toast.error(
        err instanceof Error ? err.message : tx("qb.gagal_menghapus_folder"),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={target !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{tx("qb.hapus_folder2")}{target?.name}”?</DialogTitle>
          <DialogDescription>
            {target && target.question_count > 0
              ? tx("qb.folder_ini_masih_berisi_question", { question_count: fmt(target.question_count) })
              : tx("qb.folder_hanya_bisa_dihapus_kalau")}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tx("qb.batal")}
          </Button>
          <Button
            variant="destructive"
            onClick={() => void remove()}
            disabled={busy || (target?.question_count ?? 0) > 0}
          >
            <Trash2 /> {tx("qb.hapus_folder")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
