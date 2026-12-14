"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertCircle,
  Bookmark,
  BookmarkCheck,
  ChevronLeft,
  ChevronRight,
  FileUp,
  Filter,
  Library,
  NotebookPen,
  Plus,
  Search,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { CATEGORY_LABEL } from "@/lib/labels";
import {
  ANSWER_ORIGIN_LABEL,
  facetsSchema,
  questionListSchema,
  VERIFICATION_LABEL,
  type Facets,
  type QuestionListItem,
} from "@/lib/question-schemas";
import { CATEGORIES } from "@/lib/schemas";
import { SECTION_INFO, type Section } from "@/lib/question-schemas";
import { UNFILED } from "./folder-browser";
import { AnswerOriginBadge, CategoryBadge, DifficultyDots, VerificationBadge } from "./badges";
import { useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";
import { useEnumLabels } from "@/lib/i18n/enum-labels";

const PAGE_SIZE = 20;
const FILTER_KEYS = ["category", "grammar_id", "difficulty", "source_document_id", "folder_id", "tag", "bookmarked", "verification", "answer_origin", "ownership", "unanswered"] as const;

const SORTS: Record<string, string> = {
  newest: "Terbaru",
  oldest: "Terlama",
  code: "ID soal",
  difficulty_asc: "Kesulitan naik",
  difficulty_desc: "Kesulitan turun",
  weakest: "Akurasi terendah",
};

export function QuestionList() {
  const { t: tx, locale } = useI18n();
  const L = useEnumLabels();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [data, setData] = useState<{ items: QuestionListItem[]; total: number } | null>(null);
  const [facets, setFacets] = useState<Facets | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [showFilters, setShowFilters] = useState(false);
  const [search, setSearch] = useState(params.get("q") ?? "");

  const page = Number(params.get("page") ?? "1") || 1;
  const sort = params.get("sort") ?? "newest";
  const activeFilters = FILTER_KEYS.filter((k) => params.get(k));

  const setParams = useCallback(
    (patch: Record<string, string | null>, resetPage = true) => {
      const next = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === "") next.delete(k);
        else next.set(k, v);
      }
      if (resetPage) next.delete("page");
      router.replace(`${pathname}${next.size ? `?${next}` : ""}`, { scroll: false });
    },
    [params, pathname, router],
  );

  // Lingkup dari tampilan folder: ?folder=<id|none>&section=<bagian> atau &nc=1 (perlu diklasifikasikan)
  const folderScope = params.get("folder");
  const section = params.get("section") as Section | null;
  const ncScope = params.get("nc") === "1";
  const query = useMemo(() => {
    const q = new URLSearchParams(params.toString());
    q.delete("view");
    q.delete("folder");
    q.delete("nc");
    if (folderScope === UNFILED) q.set("unfiled", "true");
    else if (folderScope) q.set("folder_id", folderScope);
    if (ncScope) q.set("needs_classification", "true");
    q.set("page_size", String(PAGE_SIZE));
    return q.toString();
  }, [params, folderScope, ncScope]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api(`/questions?${query}`, questionListSchema));
    } catch (e) {
      setError(e instanceof Error ? e.message : "");
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch saat filter berubah
    void load();
  }, [load]);

  useEffect(() => {
    api("/questions/facets", facetsSchema).then(setFacets).catch(() => setFacets(null));
  }, []);

  // Pencarian dengan debounce agar tidak memanggil API di setiap ketukan
  useEffect(() => {
    const t = setTimeout(() => {
      if ((params.get("q") ?? "") !== search.trim()) setParams({ q: search.trim() || null });
    }, 350);
    return () => clearTimeout(t);
  }, [search, params, setParams]);

  async function toggleBookmark(item: QuestionListItem) {
    const on = !item.is_bookmarked;
    setData((d) => d && { ...d, items: d.items.map((x) => (x.id === item.id ? { ...x, is_bookmarked: on } : x)) });
    try {
      await api(`/questions/${item.id}/bookmark`, null, { method: on ? "PUT" : "DELETE" });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("ql.gagal_menyimpan_bookmark"));
      setData((d) => d && { ...d, items: d.items.map((x) => (x.id === item.id ? { ...x, is_bookmarked: !on } : x)) });
    }
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  return (
    <>
      <ScopeHeader folder={folderScope} section={section} nc={ncScope} facets={facets} />
      <PageHeader
        title={
          section ? `${SECTION_INFO[section].ja} (${SECTION_INFO[section].name})` : ncScope ? tx("ql.perlu_diklasifikasikan") : folderScope ? tx("ql.semua_soal_di_folder") : tx("ql.semua_soal")
        }
        description={
          section
            ? tx(`common.sectionSub.${section}` as I18nKey)
            : ncScope
              ? tx("ql.kategori_soal_ini_dari_ai")
              : tx("ql.semua_soal_kamu_dan_soal")
        }
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href="/import">
                <FileUp /> {tx("ql.import_dokumen")}
              </Link>
            </Button>
            <Button asChild>
              <Link href="/questions/new">
                <Plus /> {tx("ql.soal_baru")}
              </Link>
            </Button>
          </>
        }
      />

      <div className="mb-4 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tx("ql.cari_teks_jepang_terjemahan_pola")}
            className="pl-9"
            aria-label={tx("ql.cari_soal")}
            maxLength={100}
          />
        </div>
        <div className="flex gap-2">
          <NativeSelect value={sort} onChange={(e) => setParams({ sort: e.target.value === "newest" ? null : e.target.value })} aria-label={tx("ql.urutkan")} className="sm:w-44">
            {Object.keys(SORTS).map((v) => (
              <option key={v} value={v}>
                {tx(`ql.sort.${v}` as I18nKey)}
              </option>
            ))}
          </NativeSelect>
          <Button variant={showFilters || activeFilters.length ? "secondary" : "outline"} onClick={() => setShowFilters((s) => !s)}>
            <Filter /> {tx("ql.filter")}{activeFilters.length ? ` (${activeFilters.length})` : ""}
          </Button>
        </div>
      </div>

      <div className={`mb-4 flex flex-wrap gap-1.5 ${section && section !== "mojigoi" ? "hidden" : ""}`}>
        <Button size="sm" variant={params.get("category") ? "ghost" : "secondary"} onClick={() => setParams({ category: null })}>
          {tx("ql.semua")}
        </Button>
        {(section === "mojigoi" ? (["kanji", "vocabulary"] as const) : CATEGORIES).map((c) => (
          <Button key={c} size="sm" variant={params.get("category") === c ? "secondary" : "ghost"} onClick={() => setParams({ category: c })}>
            <span lang="ja">{CATEGORY_LABEL[c].ja}</span>
            {locale !== "ja" && <span className="hidden sm:inline">{L.category(c)}</span>}
          </Button>
        ))}
        <Button size="sm" variant={params.get("bookmarked") ? "secondary" : "ghost"} onClick={() => setParams({ bookmarked: params.get("bookmarked") ? null : "true" })}>
          <BookmarkCheck /> {tx("ql.bookmark")}
        </Button>
      </div>

      {showFilters && <FilterPanel facets={facets} params={params} setParams={setParams} />}

      {activeFilters.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-1.5 text-sm">
          {activeFilters.map((k) => (
            <Badge key={k} variant="outline" className="gap-1">
              {filterLabel(k, params.get(k)!, facets, tx, L)}
              <button aria-label={tx("ql.hapus_filter")} onClick={() => setParams({ [k]: null })}>
                <X className="size-3" />
              </button>
            </Badge>
          ))}
          <Button size="xs" variant="link" onClick={() => setParams(Object.fromEntries(FILTER_KEYS.map((k) => [k, null])))}>
            {tx("ql.hapus_semua_filter")}
          </Button>
        </div>
      )}

      {error !== null && (
        <Alert variant="destructive" className="mb-4">
          <AlertCircle />
          <AlertTitle>{tx("ql.gagal_memuat_soal")}</AlertTitle>
          <AlertDescription>
            {error}
            <Button size="sm" variant="outline" className="mt-2" onClick={() => void load()}>
              {tx("ql.coba_lagi")}
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {loading && !data ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      ) : data && data.items.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Library />
            </EmptyMedia>
            <EmptyTitle>
              {activeFilters.length || params.get("q")
                ? tx("ql.tidak_ada_soal_yang_cocok")
                : section
                  ? tx("ql.belum_ada_soal_ja_di", { ja: SECTION_INFO[section].ja })
                  : params.size
                    ? tx("ql.belum_ada_soal_di_sini")
                    : tx("ql.bank_soal_masih_kosong")}
            </EmptyTitle>
            <EmptyDescription>
              {params.size ? tx("ql.coba_ubah_kata_kunci_atau") : tx("ql.tambahkan_soal_secara_manual_atau")}
            </EmptyDescription>
          </EmptyHeader>
          {!params.size && (
            <EmptyContent className="flex-row justify-center">
              <Button asChild>
                <Link href="/questions/new">
                  <Plus /> {tx("ql.soal_baru")}
                </Link>
              </Button>
              <Button variant="outline" asChild>
                <Link href="/import">
                  <FileUp /> {tx("ql.import_dokumen")}
                </Link>
              </Button>
            </EmptyContent>
          )}
        </Empty>
      ) : (
        data && (
          <>
            <p className="text-muted-foreground mb-2 text-sm" aria-live="polite">
              {data.total} {tx("ql.soal")}{loading ? tx("ql.memuat") : ""}
            </p>
            <ul className={`space-y-2 ${loading ? "opacity-60" : ""}`}>
              {data.items.map((q) => (
                <QuestionRow key={q.id} q={q} onBookmark={() => void toggleBookmark(q)} />
              ))}
            </ul>
            {totalPages > 1 && (
              <div className="mt-4 flex items-center justify-center gap-2">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setParams({ page: String(page - 1) }, false)}>
                  <ChevronLeft /> {tx("ql.sebelumnya")}
                </Button>
                <span className="text-muted-foreground text-sm">
                  {page} / {totalPages}
                </span>
                <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setParams({ page: String(page + 1) }, false)}>
                  {tx("ql.berikutnya")} <ChevronRight />
                </Button>
              </div>
            )}
          </>
        )
      )}
    </>
  );
}

function QuestionRow({ q, onBookmark }: { q: QuestionListItem; onBookmark: () => void }) {
  const { t: tx } = useI18n();
  const acc = q.attempts ? Math.round((q.correct * 100) / q.attempts) : null;
  return (
    <li>
      <Card className="py-3 transition-colors hover:bg-accent/40">
        <CardContent className="flex gap-3 px-4">
          <div className="min-w-0 flex-1">
            <div className="mb-1 flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-muted-foreground font-mono">{q.code}</span>
              <CategoryBadge category={q.category} />
              <DifficultyDots value={q.difficulty} />
              {!q.is_own && <Badge variant="outline">{tx("ql.contoh_sistem")}</Badge>}
              {q.verification_status !== "verified" && <VerificationBadge status={q.verification_status} />}
              {(q.answer_origin === "ai_suggested" || q.answer_origin === "unknown") && <AnswerOriginBadge origin={q.answer_origin} />}
              {q.needs_classification && <Badge variant="outline" className="border-[#d69e2e]/60 text-[#9a6412]">{tx("ql.perlu_diklasifikasikan")}</Badge>}
            </div>
            <Link href={`/questions/${q.id}`} className="block rounded-sm hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
              <p lang="ja" className="line-clamp-2 text-base">
                {q.stem_ja}
              </p>
            </Link>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
              {q.grammar.map((g) => (
                <Badge key={g.id} variant="secondary" lang="ja">
                  {g.pattern}
                </Badge>
              ))}
              {q.tags.map((t) => (
                <Badge key={t} variant="outline">
                  #{t}
                </Badge>
              ))}
              {q.folder && <span className="text-muted-foreground truncate">📁 {q.folder.name}</span>}
              {q.source_document && <span className="text-muted-foreground truncate">📄 {q.source_document.filename}</span>}
              {q.has_note && (
                <span className="text-muted-foreground inline-flex items-center gap-1">
                  <NotebookPen className="size-3" /> {tx("ql.catatan")}
                </span>
              )}
              {acc !== null && (
                <span className="text-muted-foreground">
                  · {q.attempts}{tx("ql.x_dicoba_akurasi")} {acc}%
                </span>
              )}
            </div>
          </div>
          <Button variant="ghost" size="icon-sm" onClick={onBookmark} aria-label={q.is_bookmarked ? tx("ql.hapus_bookmark") : tx("ql.bookmark")} aria-pressed={q.is_bookmarked} className="shrink-0">
            {q.is_bookmarked ? <BookmarkCheck className="text-primary" /> : <Bookmark />}
          </Button>
        </CardContent>
      </Card>
    </li>
  );
}

function FilterPanel({
  facets,
  params,
  setParams,
}: {
  facets: Facets | null;
  params: URLSearchParams | ReturnType<typeof useSearchParams>;
  setParams: (p: Record<string, string | null>) => void;
}) {
  const { t: tx } = useI18n();
  const L = useEnumLabels();
  const sel = (key: string, label: string, options: [string, string][]) => (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <NativeSelect value={params.get(key) ?? ""} onChange={(e) => setParams({ [key]: e.target.value || null })}>
        <option value="">{tx("ql.semua")}</option>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
  return (
    <Card className="mb-4 py-4">
      <CardContent className="grid gap-3 px-4 sm:grid-cols-2 lg:grid-cols-4">
        {sel("grammar_id", tx("ql.pola_grammar"), (facets?.grammar ?? []).map((g) => [g.id, `${g.pattern} (N${g.jlpt_level})`]))}
        {sel("difficulty", tx("ql.kesulitan"), [1, 2, 3, 4, 5].map((d) => [String(d), `${d}. ${L.difficulty(d)}`]))}
        {sel("folder_id", tx("ql.folder"), (facets?.folders ?? []).map((f) => [f.id, `${f.name} (${f.question_count})`]))}
        {sel("source_document_id", tx("ql.dokumen_sumber"), (facets?.documents ?? []).map((d) => [d.id, d.filename]))}
        {sel("tag", tx("ql.tag"), (facets?.tags ?? []).map((t) => [t.name, `#${t.name} (${t.question_count})`]))}
        {sel("verification", tx("ql.status_verifikasi"), Object.keys(VERIFICATION_LABEL).map((v) => [v, L.verification(v)]))}
        {sel("answer_origin", tx("ql.asal_kunci_jawaban"), Object.keys(ANSWER_ORIGIN_LABEL).map((v) => [v, L.answerOrigin(v)]))}
        {sel("ownership", tx("ql.pemilik"), [
          ["own", tx("ql.soal_saya")],
          ["system", tx("ql.contoh_sistem")],
        ])}
        {sel("unanswered", tx("ql.riwayat"), [["true", tx("ql.belum_pernah_dijawab")]])}
      </CardContent>
    </Card>
  );
}

function filterLabel(
  key: string,
  value: string,
  facets: Facets | null,
  tx: (k: I18nKey, v?: Record<string, string | number>) => string,
  L: ReturnType<typeof useEnumLabels>,
): string {
  switch (key) {
    case "category":
      return value in CATEGORY_LABEL ? L.category(value as keyof typeof CATEGORY_LABEL) : value;
    case "grammar_id":
      return facets?.grammar.find((g) => g.id === value)?.pattern ?? tx("ql.grammar");
    case "difficulty":
      return tx("ql.difficultyN", { value });
    case "folder_id":
      return `📁 ${facets?.folders.find((f) => f.id === value)?.name ?? tx("ql.folder")}`;
    case "source_document_id":
      return facets?.documents.find((d) => d.id === value)?.filename ?? tx("ql.document");
    case "tag":
      return `#${value}`;
    case "bookmarked":
      return tx("ql.bookmark");
    case "verification":
      return value in VERIFICATION_LABEL ? L.verification(value) : value;
    case "answer_origin":
      return value in ANSWER_ORIGIN_LABEL ? L.answerOrigin(value) : value;
    case "ownership":
      return value === "own" ? tx("ql.soal_saya") : tx("ql.contoh_sistem");
    case "unanswered":
      return tx("ql.unanswered");
    default:
      return value;
  }
}

function ScopeHeader({ folder, section, nc, facets }: { folder: string | null; section: Section | null; nc: boolean; facets: Facets | null }) {
  const { t: tx } = useI18n();
  const folderName = folder === UNFILED ? tx("ql.belum_dikelompokkan") : folder ? (facets?.folders.find((f) => f.id === folder)?.name ?? tx("ql.folder")) : null;
  return (
    <nav aria-label={tx("ql.breadcrumb")} className="bg-card mb-3 inline-flex max-w-full flex-wrap items-center gap-1 rounded-full border px-3 py-1 text-sm">
      <Link href="/questions" className="text-primary font-medium hover:underline">
        {tx("ql.question_bank")}
      </Link>
      {folderName && (
        <>
          <ChevronRight className="text-muted-foreground size-3.5" aria-hidden />
          <Link href={`/questions?folder=${folder}`} className="max-w-48 truncate hover:underline">
            {folderName}
          </Link>
        </>
      )}
      <ChevronRight className="text-muted-foreground size-3.5" aria-hidden />
      <span aria-current="page" className="font-medium">
        {section ? <span lang="ja">{SECTION_INFO[section].ja}</span> : nc ? tx("ql.perlu_diklasifikasikan") : tx("ql.semua_soal")}
      </span>
    </nav>
  );
}
