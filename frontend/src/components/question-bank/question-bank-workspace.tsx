"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  BarChart3,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  ClipboardList,
  Clock3,
  Database,
  ExternalLink,
  Folder,
  FolderInput,
  FolderPlus,
  History,
  Layers,
  ListChecks,
  Plus,
  Loader2,
  Minus,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  Undo2,
} from "lucide-react";
import { VkOrnaments } from "@/components/cards/vk-dashboard";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, api } from "@/lib/api";
import { JLPT_CATEGORIES } from "@/lib/content-studio-schemas";
import { INTL_LOCALE, useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";
import {
  DESTINATIONS,
  GROUP_JA,
  LEARNING_GROUPS,
  newIdempotencyKey,
  qbFolderSchema,
  qbHistorySchema,
  qbListSchema,
  qbQuestionListSchema,
  qbRecordSchema,
  deletePreviewSchema,
  deleteRecordOutSchema,
  transferOutSchema,
  transferPreviewSchema,
  type DeletePreview,
  type Destination,
  type QBFolder,
  type QBHistory,
  type QBList,
  type QBQuestionList,
  type QBRecord,
  type TransferPreview,
  type TransferState,
} from "@/lib/question-bank-schemas";
import { cn } from "@/lib/utils";
import { adminQuestionPath, QUESTION_BANK_HOME } from "@/lib/question-links";

const k = (s: string) => s as I18nKey;
const errMsg = (e: unknown, fallback: string) => {
  if (e instanceof ApiError) {
    const checks = e.extra?.checks as string[] | undefined;
    return checks?.length ? checks.join(" ") : e.message;
  }
  return e instanceof Error ? e.message : fallback;
};

type Filters = {
  level: string;
  group: string;
  folder: string; // "" semua, "none" tanpa folder, atau id folder
  review: string;
  q: string;
  sort: string;
  page: number;
  size: number;
};

/**
 * Question Bank (Resources Studio, admin only): pusat pengelolaan hasil Save Content Studio.
 * Folder/subfolder, filter, tabel, bulk selection, Edit/Update + riwayat revisi, dan dua transfer terpisah
 * (Learning Material, Media Library) dengan pratinjau dan kunci idempotensi. Semua angka dari API.
 */
export function QuestionBankWorkspace() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const f: Filters = {
    level: sp.get("level") ?? "",
    group: sp.get("group") ?? "",
    folder: sp.get("folder") ?? "",
    review: sp.get("review") ?? "",
    q: sp.get("q") ?? "",
    sort: sp.get("sort") ?? "updated",
    page: Math.max(1, Number(sp.get("page")) || 1),
    size: [10, 20, 50].includes(Number(sp.get("size"))) ? Number(sp.get("size")) : 10,
  };
  const [data, setData] = useState<QBList | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState(f.q);
  const [folderDialog, setFolderDialog] = useState<{ mode: "create" | "rename"; folder?: QBFolder } | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  const [editing, setEditing] = useState<QBRecord | null>(null);
  const [historyOf, setHistoryOf] = useState<QBRecord | null>(null);
  const [questionsOf, setQuestionsOf] = useState<QBRecord | null>(null);
  const [deleting, setDeleting] = useState<QBRecord | null>(null);
  const [transfer, setTransfer] = useState<{ dest: Destination; ids: string[] } | null>(null);
  const dateFmt = useMemo(
    () => new Intl.DateTimeFormat(INTL_LOCALE[locale], { dateStyle: "medium", timeStyle: "short" }),
    [locale],
  );
  const dayFmt = useMemo(() => new Intl.DateTimeFormat(INTL_LOCALE[locale], { dateStyle: "medium" }), [locale]);
  const qs = sp.toString();

  const setParams = useCallback(
    (patch: Partial<Record<keyof Filters, string | number>>, resetPage = true) => {
      const next = new URLSearchParams(qs);
      for (const [key, v] of Object.entries(patch)) {
        if (v === "" || v === undefined || (key === "sort" && v === "updated")) next.delete(key);
        else next.set(key, String(v));
      }
      if (resetPage && !("page" in patch)) next.delete("page");
      const s = next.toString();
      router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
    },
    [qs, pathname, router],
  );

  const load = useCallback(async () => {
    setLoading(true);
    const p = new URLSearchParams();
    const cur = new URLSearchParams(qs);
    for (const key of ["level", "group", "review", "q", "sort"]) if (cur.get(key)) p.set(key, cur.get(key)!);
    if (cur.get("document")) p.set("document_id", cur.get("document")!);
    const folder = cur.get("folder");
    if (folder === "none") p.set("folder", "none");
    else if (folder) p.set("folder_id", folder);
    p.set("page", cur.get("page") ?? "1");
    p.set("page_size", cur.get("size") ?? "10");
    try {
      setData(await api(`/question-bank/records?${p.toString()}`, qbListSchema));
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [qs]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- memuat data setiap filter URL berubah
    void load();
  }, [load]);

  // ?record=<id> (dari Save review ekstraksi atau halaman soal) langsung membuka daftar soal record itu
  const recordParam = sp.get("record");
  useEffect(() => {
    if (!recordParam) return;
    api(`/question-bank/records/${recordParam}`, qbRecordSchema)
      .then(setQuestionsOf)
      .catch(() => toast.error(t("qbw.loadError")));
  }, [recordParam, t]);

  // Pencarian ditunda sedikit agar tidak memanggil API di setiap ketukan
  useEffect(() => {
    if (search === f.q) return;
    const id = setTimeout(() => setParams({ q: search.trim() }), 350);
    return () => clearTimeout(id);
  }, [search, f.q, setParams]);

  const items = useMemo(() => data?.items ?? [], [data]);
  const allOnPage = items.length > 0 && items.every((r) => selected.has(r.id));
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const toggleAll = () =>
    setSelected((s) => {
      const n = new Set(s);
      if (allOnPage) items.forEach((r) => n.delete(r.id));
      else items.forEach((r) => n.add(r.id));
      return n;
    });
  const ids = [...selected];
  const sum = data?.summary;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  const levelsPresent = sum ? Object.keys(sum.level_records).map(Number).sort((a, b) => a - b) : [];
  const groupsPresent = sum ? Object.values(sum.groups).filter(Boolean).length : 0;

  const startTransfer = (dest: Destination, only?: string[]) => {
    const list = only ?? ids;
    if (!list.length) {
      toast.error(t("qbw.selectFirst"));
      return;
    }
    setTransfer({ dest, ids: list });
  };
  const startEdit = () => {
    const rec = items.find((r) => r.id === ids[0]);
    if (ids.length !== 1 || !rec) {
      toast.error(t("qbw.pickOne"));
      return;
    }
    setEditing(rec);
  };

  return (
    <div className="manabi-glass manabi-studio relative" data-testid="question-bank-workspace">
      <SceneBackdrop theme="fuji-koi" />
      <VkOrnaments />
      <header className="cs-hero pb-4!">
        <nav aria-label="Breadcrumb" className="cs-eyebrow mb-2 flex items-center gap-1.5">
          <span>{t("nav.group.resources")}</span>
          <ChevronRight className="size-3" aria-hidden />
          <span aria-current="page">{t("qbw.title")}</span>
        </nav>
        <h1 className="cs-title cs-hero-title flex items-center gap-3">
          <Database className="size-9 text-[var(--cs-accent)]" aria-hidden /> {t("qbw.title")}
        </h1>
        <p className="cs-sub cs-hero-sub max-w-3xl">{t("qbw.sub")}</p>
      </header>

      {/* Ringkasan: angka nyata dari API */}
      <section className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5" aria-label={t("qbw.title")}>
        <Stat icon={ClipboardList} label={t("qbw.statQuestions")} value={sum ? sum.total_questions.toLocaleString(INTL_LOCALE[locale]) : null} sub={sum ? t("qbw.statFiles", { n: sum.total_records }) : undefined} />
        <Stat icon={BarChart3} label={t("qbw.statLevels")} value={sum ? levelRange(levelsPresent) : null} />
        <Stat icon={Layers} label={t("qbw.statCategories")} value={sum ? `${groupsPresent} / 4` : null} />
        <Stat icon={Clock3} label={t("qbw.statInReview")} value={sum ? String(sum.in_review) : null} onClick={() => setParams({ review: f.review === "in_review" ? "" : "in_review" })} pressed={f.review === "in_review"} />
        <Stat icon={Check} label={t("qbw.statReady")} value={sum ? String(sum.ready_to_transfer) : null} />
      </section>

      {/* Toolbar */}
      <section className="cs-card mb-4 flex flex-wrap items-center gap-2 p-3">
        <button type="button" className="cs-ghost" onClick={() => setFolderDialog({ mode: "create" })} data-testid="qb-new-folder">
          <FolderPlus className="size-4" aria-hidden /> {t("qbw.newFolder")}
        </button>
        <button type="button" className="cs-ghost" onClick={startEdit} disabled={ids.length !== 1}>
          <Pencil className="size-4" aria-hidden /> {t("qbw.editUpdate")}
        </button>
        <button type="button" className="cs-ghost" onClick={() => setMoveOpen(true)} disabled={!ids.length}>
          <FolderInput className="size-4" aria-hidden /> {t("qbw.move")}
        </button>
        <button type="button" className="cs-ghost border-emerald-300! bg-emerald-50/80! text-emerald-900! dark:bg-emerald-900/20! dark:text-emerald-100!" onClick={() => startTransfer("learning_material")} disabled={!ids.length} data-testid="qb-transfer-lm">
          <BookOpen className="size-4" aria-hidden /> {t("qbw.toLM")}
        </button>
        <button type="button" className="cs-ghost border-indigo-300! bg-indigo-50/80! text-indigo-900! dark:bg-indigo-900/20! dark:text-indigo-100!" onClick={() => startTransfer("media_library")} disabled={!ids.length} data-testid="qb-transfer-ml">
          <BarChart3 className="size-4" aria-hidden /> {t("qbw.toML")}
        </button>
        <Link href={`${QUESTION_BANK_HOME}/questions/new`} className="cs-ghost" data-testid="qb-new-question">
          <Plus className="size-4" aria-hidden /> {t("qbw.newQuestion")}
        </Link>
        <span className="ml-auto text-xs text-[var(--cs-muted)]" aria-live="polite">
          {ids.length > 0 && t("qbw.selected", { n: ids.length })}
        </span>
      </section>

      {sum && sum.unlinked_questions > 0 && (
        <div className="cs-card mb-4 flex items-start gap-2 border-amber-300! bg-amber-50/80! p-3 text-sm text-amber-900 dark:bg-amber-900/20! dark:text-amber-100" role="status" data-testid="qb-unlinked">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t("qbw.unlinked", { n: sum.unlinked_questions })}
        </div>
      )}
      {sp.get("document") && (
        <p className="mb-3 text-xs text-[var(--cs-muted)]">
          {t("qbw.filteredByFile")}{" "}
          <button type="button" className="font-semibold text-[var(--cs-accent)] underline" onClick={() => router.replace(pathname)}>
            {t("qbw.clearFilter")}
          </button>
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
        <FolderTree
          data={data}
          filters={f}
          setParams={setParams}
          onCreate={() => setFolderDialog({ mode: "create" })}
          onRename={(folder) => setFolderDialog({ mode: "rename", folder })}
          onDeleted={load}
        />

        <section className="cs-card min-w-0 p-3 sm:p-4">
          <div className="mb-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,1.4fr)]">
            <NativeSelect aria-label={t("qbw.col.level")} value={f.level} onChange={(e) => setParams({ level: e.target.value })}>
              <option value="">{t("qbw.allLevels")}</option>
              {[1, 2, 3, 4, 5].map((l) => (
                <option key={l} value={l}>
                  N{l}
                </option>
              ))}
              <option value="unassigned">{t("qbw.unassigned")}</option>
            </NativeSelect>
            <NativeSelect aria-label={t("qbw.col.category")} value={f.group} onChange={(e) => setParams({ group: e.target.value })}>
              <option value="">{t("qbw.allGroups")}</option>
              {LEARNING_GROUPS.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.ja}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect aria-label={t("qbw.col.review")} value={f.review} onChange={(e) => setParams({ review: e.target.value })}>
              <option value="">{t("qbw.reviewAll")}</option>
              {(["approved", "in_review", "empty"] as const).map((r) => (
                <option key={r} value={r}>
                  {t(k(`qbw.review.${r}`))}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect aria-label="Sort" value={f.sort} onChange={(e) => setParams({ sort: e.target.value })}>
              {(["updated", "name", "level", "questions"] as const).map((s) => (
                <option key={s} value={s}>
                  {t(k(`qbw.sort.${s}`))}
                </option>
              ))}
            </NativeSelect>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[var(--cs-muted)]" aria-hidden />
              <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("qbw.search")} aria-label={t("qbw.search")} className="h-9 pl-9" />
            </div>
          </div>

          <Crumbs data={data} filters={f} />

          {error ? (
            <div className="cs-empty" role="alert">
              <CircleAlert className="mx-auto mb-2 size-5 text-amber-600" aria-hidden />
              {t("qbw.loadError")}{" "}
              <button type="button" className="font-semibold text-[var(--cs-accent)] underline" onClick={() => void load()}>
                {t("qbw.retry")}
              </button>
            </div>
          ) : data === null ? (
            <Skeleton className="h-72 w-full rounded-xl" />
          ) : items.length === 0 ? (
            <div className="cs-empty">{data.summary.total_records === 0 ? t("qbw.empty") : t("qbw.emptyFiltered")}</div>
          ) : (
            <div className={cn("overflow-x-auto", loading && "opacity-60")} aria-busy={loading}>
              <table className="cs-table w-full min-w-[860px] text-sm">
                <thead>
                  <tr>
                    <th className="w-8">
                      <input type="checkbox" className="cs-check" checked={allOnPage} onChange={toggleAll} aria-label={t("qbw.selectAll")} />
                    </th>
                    <th>{t("qbw.col.name")}</th>
                    <th>{t("qbw.col.level")}</th>
                    <th>{t("qbw.col.category")}</th>
                    <th className="text-right!">{t("qbw.col.questions")}</th>
                    <th>{t("qbw.col.review")}</th>
                    <th>{t("qbw.col.updated")}</th>
                    <th className="text-center!">
                      {t("qbw.col.transfer")}
                      <span className="mt-0.5 flex justify-center gap-3 text-[0.62rem] normal-case tracking-normal">
                        <span>{t("qbw.dest.learning_material")}</span>
                        <span>{t("qbw.dest.media_library")}</span>
                      </span>
                    </th>
                    <th className="text-right!">{t("qbw.col.actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((r) => (
                    <tr key={r.id} data-testid="qb-row" aria-selected={selected.has(r.id)}>
                      <td>
                        <input type="checkbox" className="cs-check" checked={selected.has(r.id)} onChange={() => toggle(r.id)} aria-label={t("qbw.selectRow", { name: r.name })} />
                      </td>
                      <td className="max-w-[16rem]">
                        <button type="button" className="block max-w-full truncate text-left font-semibold text-[var(--cs-title)] hover:underline" title={r.name} onClick={() => setQuestionsOf(r)}>
                          {r.name}
                        </button>
                        <p className="flex items-center gap-1 truncate text-xs text-[var(--cs-muted)]" title={[r.folder_path, ...r.source_files].filter(Boolean).join(" · ")}>
                          {r.folder_path && (
                            <>
                              <Folder className="size-3 shrink-0 text-[#d9a441]" aria-label={t("qbw.col.folder")} />
                              <span className="truncate">{r.folder_path}</span> ·
                            </>
                          )}
                          <span className="truncate">
                            {r.kind === "collection"
                              ? `${t("qbw.collection")}${r.system_owned ? ` · ${t("qbw.systemOwned")}` : r.owner_name ? ` · ${r.owner_name}` : ""}`
                              : (r.source_files[0] ?? r.file_type)}
                          </span>
                          {r.source_files.length > 1 && ` +${r.source_files.length - 1}`} · v{r.version}
                        </p>
                      </td>
                      <td>{r.jlpt_level ? <span className="cs-level-tag">N{r.jlpt_level}</span> : <span className="text-xs text-[var(--cs-muted)]">{t("qbw.unassigned")}</span>}</td>
                      <td className="max-w-[14rem]">
                        <span lang="ja" className="text-xs">
                          {r.learning_groups.map((g) => GROUP_JA[g]).join("、") || "—"}
                        </span>
                      </td>
                      <td className="text-right tabular-nums">
                        {r.question_count}
                        {r.gradable_count !== r.question_count && <span className="block text-[0.65rem] text-[var(--cs-muted)]">{r.gradable_count} ✓</span>}
                      </td>
                      <td>
                        <ReviewPill state={r.review_state} pending={r.pending_review} />
                      </td>
                      <td className="text-xs whitespace-nowrap" title={dateFmt.format(new Date(r.updated_at))}>{dayFmt.format(new Date(r.updated_at))}</td>
                      <td>
                        <span className="flex justify-center gap-6">
                          {DESTINATIONS.map((d) => (
                            <TransferDot key={d} state={r.transfers[d]} dest={d} />
                          ))}
                        </span>
                      </td>
                      <td className="text-right whitespace-nowrap">
                        <button type="button" className="cs-icon-btn" onClick={() => setEditing(r)} aria-label={t("qbw.edit", { name: r.name })} title={t("qbw.editUpdate")}>
                          <Pencil className="size-4" aria-hidden />
                        </button>
                        <button type="button" className="cs-icon-btn text-red-700!" onClick={() => setDeleting(r)} aria-label={t("qbw.del.open", { name: r.name })} title={t("qbw.del.btn")} data-testid="qb-delete">
                          <Trash2 className="size-4" aria-hidden />
                        </button>
                        <button type="button" className="cs-icon-btn" onClick={() => setHistoryOf(r)} aria-label={t("qbw.openHistory", { name: r.name })} title={t("qbw.history")}>
                          <History className="size-4" aria-hidden />
                        </button>
                        <button type="button" className="cs-icon-btn" onClick={() => setQuestionsOf(r)} aria-label={t("qbw.openQuestions", { name: r.name })} title={t("qbw.questions")} data-testid="qb-open-questions">
                          <ListChecks className="size-4" aria-hidden />
                        </button>
                        {r.material_id && (
                          <Link href={`/resources/content-studio/${r.material_id}`} className="cs-icon-btn" aria-label={t("qbw.openStudio")} title={t("qbw.openStudio")}>
                            <ExternalLink className="size-4" aria-hidden />
                          </Link>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {data && data.total > 0 && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--cs-muted)]">
              <span>{t("qbw.shown", { n: data.total })}</span>
              <span className="flex items-center gap-2">
                <label className="flex items-center gap-1.5">
                  {t("qbw.perPage")}
                  <NativeSelect className="w-20" value={String(f.size)} onChange={(e) => setParams({ size: e.target.value })}>
                    {[10, 20, 50].map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </NativeSelect>
                </label>
                <button type="button" className="cs-icon-btn" disabled={f.page <= 1} onClick={() => setParams({ page: f.page - 1 }, false)} aria-label={t("qbw.prev")}>
                  <ChevronLeft className="size-4" aria-hidden />
                </button>
                <span className="tabular-nums" aria-live="polite">
                  {f.page} / {pages}
                </span>
                <button type="button" className="cs-icon-btn" disabled={f.page >= pages} onClick={() => setParams({ page: f.page + 1 }, false)} aria-label={t("qbw.next")}>
                  <ChevronRight className="size-4" aria-hidden />
                </button>
              </span>
            </div>
          )}
        </section>
      </div>

      {folderDialog && (
        <FolderDialog
          mode={folderDialog.mode}
          folder={folderDialog.folder}
          folders={data?.folders ?? []}
          defaultParent={f.folder && f.folder !== "none" ? f.folder : ""}
          onClose={() => setFolderDialog(null)}
          onDone={() => {
            setFolderDialog(null);
            void load();
          }}
        />
      )}
      {moveOpen && (
        <MoveDialog
          ids={ids}
          folders={data?.folders ?? []}
          onClose={() => setMoveOpen(false)}
          onDone={() => {
            setMoveOpen(false);
            void load();
          }}
        />
      )}
      {editing && (
        <EditSheet
          record={editing}
          folders={data?.folders ?? []}
          onClose={() => setEditing(null)}
          onSaved={() => void load()}
          onTransfer={(d) => startTransfer(d, [editing.id])}
          dateFmt={dateFmt}
        />
      )}
      {deleting && (
        <DeleteDialog
          record={deleting}
          onClose={() => setDeleting(null)}
          onDone={() => {
            setDeleting(null);
            setSelected(new Set());
            void load();
          }}
        />
      )}
      {historyOf && <HistorySheet record={historyOf} onClose={() => setHistoryOf(null)} dateFmt={dateFmt} />}
      {questionsOf && (
        <QuestionsSheet
          record={questionsOf}
          onClose={() => {
            setQuestionsOf(null);
            if (recordParam) {
              const next = new URLSearchParams(qs);
              next.delete("record");
              const s2 = next.toString();
              router.replace(s2 ? `${pathname}?${s2}` : pathname, { scroll: false });
            }
          }}
        />
      )}
      {transfer && (
        <TransferDialog
          dest={transfer.dest}
          ids={transfer.ids}
          onClose={() => setTransfer(null)}
          onDone={() => {
            setTransfer(null);
            setSelected(new Set());
            void load();
          }}
        />
      )}
    </div>
  );
}

/** "N1 – N4" bila berurutan, selain itu daftar (N1 · N3). */
function levelRange(levels: number[]): string {
  if (!levels.length) return "—";
  const contiguous = levels.every((l, i) => i === 0 || l === levels[i - 1] + 1);
  return contiguous && levels.length > 2 ? `N${levels[0]} – N${levels[levels.length - 1]}` : levels.map((l) => `N${l}`).join(" · ");
}

function Stat({
  icon: Icon,
  label,
  value,
  sub,
  onClick,
  pressed,
}: {
  icon: typeof Database;
  label: string;
  value: string | null;
  sub?: string;
  onClick?: () => void;
  pressed?: boolean;
}) {
  const body = (
    <>
      <span className="flex items-center gap-2">
        <span className="cs-icon">
          <Icon className="size-4" aria-hidden />
        </span>
        <span className="cs-stat-label">{label}</span>
      </span>
      {value === null ? <Skeleton className="h-7 w-20" /> : <span className="cs-stat-value text-[1.55rem]!">{value}</span>}
      {sub && <span className="text-xs text-[var(--cs-muted)]">{sub}</span>}
    </>
  );
  return onClick ? (
    <button type="button" className="cs-stat text-left" onClick={onClick} aria-pressed={pressed}>
      {body}
    </button>
  ) : (
    <div className="cs-stat">{body}</div>
  );
}

function ReviewPill({ state, pending }: { state: QBRecord["review_state"]; pending: number }) {
  const { t } = useI18n();
  const cls = {
    approved: "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-100",
    in_review: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-900/30 dark:text-amber-100",
    empty: "bg-stone-50 text-stone-600 border-stone-200 dark:bg-white/5 dark:text-stone-300",
  }[state];
  const Icon = state === "approved" ? Check : state === "in_review" ? Clock3 : Minus;
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[0.7rem] font-semibold whitespace-nowrap", cls)}>
      <Icon className="size-3" aria-hidden /> {t(k(`qbw.review.${state}`))}
      {state === "in_review" && pending > 0 && ` (${pending})`}
    </span>
  );
}

function TransferDot({ state, dest }: { state: TransferState | undefined; dest: Destination }) {
  const { t } = useI18n();
  const st = state?.status ?? "not_transferred";
  const label = `${t(k(`qbw.dest.${dest}`))}: ${t(k(`qbw.status.${st}`))}${state?.last_error ? ` · ${t("qbw.lastError", { msg: state.last_error })}` : ""}`;
  const map = {
    transferred: { Icon: Check, cls: "text-emerald-700 dark:text-emerald-300" },
    outdated: { Icon: RefreshCw, cls: "text-amber-700 dark:text-amber-300" },
    failed: { Icon: CircleAlert, cls: "text-red-700 dark:text-red-300" },
    queued: { Icon: Loader2, cls: "text-indigo-700" },
    not_transferred: { Icon: Minus, cls: "text-[var(--cs-muted)]" },
  }[st];
  return (
    <span title={label} className={cn("inline-flex items-center", map.cls)} data-status={st}>
      <map.Icon className="size-4" aria-hidden />
      <span className="sr-only">{label}</span>
    </span>
  );
}

function Crumbs({ data, filters }: { data: QBList | null; filters: Filters }) {
  const { t } = useI18n();
  const parts = [t("qbw.title")];
  const folder = data?.folders.find((x) => x.id === filters.folder);
  if (folder) parts.push(...folder.path.split(" / "));
  else if (filters.folder === "none") parts.push(t("qbw.noFolder"));
  if (filters.level) parts.push(filters.level === "unassigned" ? t("qbw.unassigned") : `N${filters.level}`);
  if (filters.group) parts.push(GROUP_JA[filters.group] ?? filters.group);
  return (
    <p className="mb-2 flex flex-wrap items-center gap-1 text-xs font-semibold text-[var(--cs-accent)]" aria-label="Breadcrumb">
      {parts.map((p, i) => (
        <span key={`${p}-${i}`} className="flex items-center gap-1">
          {i > 0 && <ChevronRight className="size-3 text-[var(--cs-muted)]" aria-hidden />}
          <span className={i > 0 ? "text-[var(--cs-title)]" : undefined}>{p}</span>
        </span>
      ))}
    </p>
  );
}

function FolderTree({
  data,
  filters,
  setParams,
  onCreate,
  onRename,
  onDeleted,
}: {
  data: QBList | null;
  filters: Filters;
  setParams: (p: Partial<Record<keyof Filters, string | number>>) => void;
  onCreate: () => void;
  onRename: (f: QBFolder) => void;
  onDeleted: () => void;
}) {
  const { t } = useI18n();
  const folders = data?.folders ?? [];
  const sum = data?.summary;
  const children = (pid: string | null) => folders.filter((x) => x.parent_id === pid);
  const node = (label: React.ReactNode, active: boolean, onClick: () => void, count?: number, depth = 0, testid?: string) => (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "true" : undefined}
      data-testid={testid}
      className={cn(
        "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors hover:bg-[var(--cs-soft)]",
        active && "bg-[#f7e6e1] font-semibold text-[#9c3f33] dark:bg-white/10 dark:text-[#ffb3b9]",
      )}
      style={{ paddingLeft: `${0.5 + depth * 0.9}rem` }}
    >
      <Folder className={cn("size-4 shrink-0", active ? "text-[#c98262]" : "text-[#d9a441]")} aria-hidden />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count !== undefined && <span className="text-xs tabular-nums text-[var(--cs-muted)]">{count.toLocaleString()}</span>}
    </button>
  );
  const renderFolder = (x: QBFolder, depth: number): React.ReactNode => (
    <li key={x.id}>
      <div className="group flex items-center">
        <div className="min-w-0 flex-1">{node(x.name, filters.folder === x.id, () => setParams({ folder: filters.folder === x.id ? "" : x.id }), x.record_count, depth, "qb-folder")}</div>
        <button type="button" className="cs-icon-btn opacity-60 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => onRename(x)} aria-label={`${t("qbw.renameFolder")}: ${x.name}`}>
          <Pencil className="size-3.5" aria-hidden />
        </button>
        {x.record_count === 0 && children(x.id).length === 0 && (
          <button
            type="button"
            className="cs-icon-btn opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
            aria-label={`${t("qbw.delete")}: ${x.name}`}
            onClick={async () => {
              if (!window.confirm(t("qbw.folderDeleteConfirm", { name: x.name }))) return;
              try {
                await api(`/question-bank/folders/${x.id}`, null, { method: "DELETE" });
                toast.success(t("qbw.folderDeleted"));
                if (filters.folder === x.id) setParams({ folder: "" });
                onDeleted();
              } catch (e) {
                toast.error(errMsg(e, t("qbw.loadError")));
              }
            }}
          >
            <Trash2 className="size-3.5" aria-hidden />
          </button>
        )}
      </div>
      {children(x.id).length > 0 && <ul>{children(x.id).map((c) => renderFolder(c, depth + 1))}</ul>}
    </li>
  );
  return (
    <aside className="cs-card h-fit p-3" aria-label={t("qbw.folders")}>
      <div className="mb-2 flex items-center justify-between">
        <h2 className="cs-h2 text-base!">{t("qbw.folders")}</h2>
        <button type="button" className="cs-icon-btn" onClick={onCreate} aria-label={t("qbw.newFolder")}>
          <FolderPlus className="size-4" aria-hidden />
        </button>
      </div>
      {node(t("qbw.allRecords"), !filters.folder && !filters.level && !filters.group, () => setParams({ folder: "", level: "", group: "" }), sum?.total_records)}
      <p className="cs-eyebrow mt-3 mb-1 px-2">{t("qbw.byLevel")}</p>
      {[1, 2, 3, 4, 5].map((l) =>
        node(`N${l}`, filters.level === String(l), () => setParams({ level: filters.level === String(l) ? "" : String(l) }), sum?.levels[String(l)] ?? 0, 1),
      )}
      <p className="cs-eyebrow mt-3 mb-1 px-2">{t("qbw.byGroup")}</p>
      {LEARNING_GROUPS.map((g) => (
        <div key={g.id} lang="ja">
          {node(g.ja, filters.group === g.id, () => setParams({ group: filters.group === g.id ? "" : g.id }), sum?.groups[g.id] ?? 0, 1)}
        </div>
      ))}
      <p className="cs-eyebrow mt-3 mb-1 px-2">{t("qbw.myFolders")}</p>
      <ul>{children(null).map((x) => renderFolder(x, 1))}</ul>
      {node(t("qbw.noFolder"), filters.folder === "none", () => setParams({ folder: filters.folder === "none" ? "" : "none" }), undefined, 1)}
    </aside>
  );
}

function FolderOptions({ folders, exclude }: { folders: QBFolder[]; exclude?: Set<string> }) {
  return (
    <>
      {[...folders]
        .filter((x) => !exclude?.has(x.id))
        .sort((a, b) => a.path.localeCompare(b.path))
        .map((x) => (
          <option key={x.id} value={x.id}>
            {x.path}
          </option>
        ))}
    </>
  );
}

function descendants(folders: QBFolder[], id: string): Set<string> {
  const out = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const x of folders) if (x.parent_id && out.has(x.parent_id) && !out.has(x.id)) {
      out.add(x.id);
      grew = true;
    }
  }
  return out;
}

function FolderDialog({
  mode,
  folder,
  folders,
  defaultParent,
  onClose,
  onDone,
}: {
  mode: "create" | "rename";
  folder?: QBFolder;
  folders: QBFolder[];
  defaultParent: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(folder?.name ?? "");
  const [parent, setParent] = useState(mode === "rename" ? (folder?.parent_id ?? "") : defaultParent);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      const body = { name: name.trim(), parent_id: parent || null };
      if (mode === "create") await api("/question-bank/folders", qbFolderSchema, { method: "POST", body });
      else await api(`/question-bank/folders/${folder!.id}`, qbFolderSchema, { method: "PATCH", body });
      toast.success(mode === "create" ? t("qbw.folderCreated") : t("qbw.folderSaved"));
      onDone();
    } catch (err) {
      toast.error(errMsg(err, t("qbw.loadError")));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="manabi-studio">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{mode === "create" ? t("qbw.newFolder") : t("qbw.renameFolder")}</DialogTitle>
            <DialogDescription>{t("qbw.sub")}</DialogDescription>
          </DialogHeader>
          <label className="grid gap-1.5">
            <span className="cs-label">{t("qbw.folderName")}</span>
            <Input autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} required data-testid="qb-folder-name" />
          </label>
          <label className="grid gap-1.5">
            <span className="cs-label">{t("qbw.parentFolder")}</span>
            <NativeSelect value={parent} onChange={(e) => setParent(e.target.value)}>
              <option value="">{t("qbw.rootFolder")}</option>
              <FolderOptions folders={folders} exclude={folder ? descendants(folders, folder.id) : undefined} />
            </NativeSelect>
          </label>
          <DialogFooter>
            <button type="button" className="cs-ghost" onClick={onClose}>
              {t("qbw.cancel")}
            </button>
            <button type="submit" className="cs-primary" disabled={busy || !name.trim()}>
              {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {mode === "create" ? t("qbw.create") : t("qbw.save")}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function MoveDialog({ ids, folders, onClose, onDone }: { ids: string[]; folders: QBFolder[]; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true);
    try {
      const out = await api("/question-bank/records/move", null, { method: "POST", body: { record_ids: ids, folder_id: target || null } });
      void out;
      toast.success(t("qbw.moved", { n: ids.length }));
      onDone();
    } catch (e) {
      toast.error(errMsg(e, t("qbw.loadError")));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="manabi-studio">
        <DialogHeader>
          <DialogTitle>{t("qbw.move")}</DialogTitle>
          <DialogDescription>{t("qbw.moveTo", { n: ids.length })}</DialogDescription>
        </DialogHeader>
        <NativeSelect value={target} onChange={(e) => setTarget(e.target.value)} aria-label={t("qbw.fieldFolder")}>
          <option value="">{t("qbw.rootFolder")}</option>
          <FolderOptions folders={folders} />
        </NativeSelect>
        <DialogFooter>
          <button type="button" className="cs-ghost" onClick={onClose}>
            {t("qbw.cancel")}
          </button>
          <button type="button" className="cs-primary" disabled={busy} onClick={() => void submit()}>
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {t("qbw.move")}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditSheet({
  record,
  folders,
  onClose,
  onSaved,
  onTransfer,
  dateFmt,
}: {
  record: QBRecord;
  folders: QBFolder[];
  onClose: () => void;
  onSaved: () => void;
  onTransfer: (d: Destination) => void;
  dateFmt: Intl.DateTimeFormat;
}) {
  const { t } = useI18n();
  const [rec, setRec] = useState(record);
  const [name, setName] = useState(record.name);
  const [level, setLevel] = useState(record.jlpt_level ? String(record.jlpt_level) : "");
  const [cats, setCats] = useState<string[]>(record.target_categories);
  const [desc, setDesc] = useState(record.description ?? "");
  const [src, setSrc] = useState(record.source_note ?? "");
  const [folder, setFolder] = useState(record.folder_id ?? "");
  const [busy, setBusy] = useState(false);
  const [hist, setHist] = useState<QBHistory | null>(null);
  const loadHist = useCallback(() => {
    api(`/question-bank/records/${record.id}/history`, qbHistorySchema).then(setHist).catch(() => setHist(null));
  }, [record.id]);
  useEffect(() => {
    loadHist();
  }, [loadHist]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const body: Record<string, unknown> = {};
    if (name.trim() !== rec.name) body.name = name.trim();
    if ((level ? Number(level) : null) !== rec.jlpt_level) body.jlpt_level = level ? Number(level) : null;
    if (cats.join() !== rec.target_categories.join()) body.target_categories = cats;
    if ((desc.trim() || null) !== rec.description) body.description = desc;
    if ((src.trim() || null) !== rec.source_note) body.source_note = src;
    if ((folder || null) !== rec.folder_id) body.folder_id = folder || null;
    if (!Object.keys(body).length) {
      toast(t("qbw.noChanges"));
      return;
    }
    setBusy(true);
    try {
      const out = await api(`/question-bank/records/${rec.id}`, qbRecordSchema, { method: "PATCH", body });
      setRec(out);
      toast.success(t("qbw.saved", { v: out.version }));
      onSaved();
      loadHist();
    } catch (err) {
      toast.error(errMsg(err, t("qbw.loadError")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="manabi-studio w-full overflow-y-auto sm:max-w-xl" data-testid="qb-edit-sheet">
        <SheetHeader>
          <SheetTitle>
            {t("qbw.editTitle")} · {t("qbw.version", { v: rec.version })}
          </SheetTitle>
          <SheetDescription>{t("qbw.editHint")}</SheetDescription>
        </SheetHeader>
        <form onSubmit={save} className="grid gap-4 px-4 pb-4">
          <label className="grid gap-1.5">
            <span className="cs-label">{t("qbw.fieldName")}</span>
            <Input value={name} maxLength={160} onChange={(e) => setName(e.target.value)} required />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1.5">
              <span className="cs-label">{t("qbw.fieldLevel")}</span>
              <NativeSelect value={level} onChange={(e) => setLevel(e.target.value)}>
                <option value="">{t("qbw.noLevel")}</option>
                {[5, 4, 3, 2, 1].map((l) => (
                  <option key={l} value={l}>
                    N{l}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className="grid gap-1.5">
              <span className="cs-label">{t("qbw.fieldFolder")}</span>
              <NativeSelect value={folder} onChange={(e) => setFolder(e.target.value)}>
                <option value="">{t("qbw.rootFolder")}</option>
                <FolderOptions folders={folders} />
              </NativeSelect>
            </label>
          </div>
          {rec.kind !== "collection" && (
          <fieldset className="grid gap-1.5">
            <legend className="cs-label mb-1.5">{t("qbw.fieldCategories")}</legend>
            <div className="flex flex-wrap gap-1.5">
              {JLPT_CATEGORIES.map((c) => {
                const on = cats.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={on}
                    className={cn("cs-chip", on && "cs-chip-on")}
                    onClick={() => setCats((s) => (on ? s.filter((x) => x !== c.id) : [...s, c.id]))}
                  >
                    <span lang="ja">{c.ja}</span> {t(k(`cs.category.${c.id}`))} {rec.category_counts[c.id] ? `· ${rec.category_counts[c.id]}` : ""}
                  </button>
                );
              })}
            </div>
          </fieldset>
          )}
          {rec.kind !== "collection" && (
          <>
          <label className="grid gap-1.5">
            <span className="cs-label">{t("qbw.fieldDescription")}</span>
            <Textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={3} maxLength={4000} />
          </label>
          <label className="grid gap-1.5">
            <span className="cs-label">{t("qbw.fieldSource")}</span>
            <Input value={src} onChange={(e) => setSrc(e.target.value)} maxLength={255} />
          </label>
          </>
          )}
          {rec.kind === "collection" ? (
            <p className="rounded-xl border border-[var(--cs-border)] p-3 text-xs text-[var(--cs-muted)]">{t("qbw.collectionHint")}</p>
          ) : (
          <div className="rounded-xl border border-[var(--cs-border)] p-3 text-xs">
            <p className="cs-label mb-1 text-xs!">{t("qbw.sourceFiles")}</p>
            <ul className="list-inside list-disc text-[var(--cs-muted)]">
              {rec.source_files.map((s) => (
                <li key={s} className="truncate">
                  {s}
                </li>
              ))}
            </ul>
            <p className="mt-2">
              <Link href={`/resources/content-studio/${rec.material_id}`} className="font-semibold text-[var(--cs-accent)] underline-offset-2 hover:underline">
                {t("qbw.openStudio")}
              </Link>
            </p>
          </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="cs-primary" disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {t("qbw.save")}
            </button>
            {DESTINATIONS.filter((d) => rec.kind !== "collection" || d === "learning_material").map((d) => (
              <button key={d} type="button" className="cs-ghost" onClick={() => onTransfer(d)}>
                {d === "learning_material" ? <BookOpen className="size-4" aria-hidden /> : <BarChart3 className="size-4" aria-hidden />}
                {t(k(`qbw.dest.${d}`))}: {t(k(`qbw.status.${rec.transfers[d]?.status ?? "not_transferred"}`))}
              </button>
            ))}
          </div>
        </form>
        <div className="px-4 pb-6">
          <h3 className="cs-h2 mb-2 text-base!">{t("qbw.historyTitle")}</h3>
          <HistoryList hist={hist} dateFmt={dateFmt} />
        </div>
      </SheetContent>
    </Sheet>
  );
}

const CATEGORY_LABEL: Record<string, string> = {
  kanji: "漢字", vocabulary: "語彙", grammar: "文法", reading: "読解", listening: "聴解",
};

/** Daftar soal di dalam satu record. Setiap soal dibuka/diedit di halaman soal Question Bank. */
function QuestionsSheet({ record, onClose }: { record: QBRecord; onClose: () => void }) {
  const { t } = useI18n();
  const [cat, setCat] = useState("");
  const [q, setQ] = useState("");
  const [needle, setNeedle] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<QBQuestionList | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setNeedle(q.trim()), 300);
    return () => clearTimeout(id);
  }, [q]);
  useEffect(() => {
    const p = new URLSearchParams({ page: String(page), page_size: "50" });
    if (cat) p.set("category", cat);
    if (needle) p.set("q", needle);
    api(`/question-bank/records/${record.id}/questions?${p.toString()}`, qbQuestionListSchema)
      .then((d) => {
        setData(d);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, [record.id, cat, needle, page]);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="manabi-studio w-full overflow-y-auto sm:max-w-2xl" data-testid="qb-questions-sheet">
        <SheetHeader>
          <SheetTitle>{record.name}</SheetTitle>
          <SheetDescription>
            {record.kind === "collection" ? t("qbw.collection") : (record.source_files[0] ?? record.file_type)} ·{" "}
            {t("qbw.questionsCount", { n: record.question_count })}
          </SheetDescription>
        </SheetHeader>
        <div className="grid gap-3 px-4 pb-6">
          <div className="flex flex-wrap gap-2">
            <NativeSelect className="w-40" aria-label={t("qbw.col.category")} value={cat} onChange={(e) => { setCat(e.target.value); setPage(1); }}>
              <option value="">{t("qbw.allGroups")}</option>
              {Object.entries(data?.category_counts ?? {}).map(([c, n]) => (
                <option key={c} value={c}>
                  {CATEGORY_LABEL[c] ?? c} · {n}
                </option>
              ))}
            </NativeSelect>
            <Input type="search" className="h-9 flex-1" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder={t("qbw.searchQuestions")} aria-label={t("qbw.searchQuestions")} />
          </div>
          {failed ? (
            <div className="cs-empty" role="alert">{t("qbw.loadError")}</div>
          ) : !data ? (
            <Skeleton className="h-48 w-full" />
          ) : data.items.length === 0 ? (
            <div className="cs-empty">{t("qbw.noQuestions")}</div>
          ) : (
            <ul className="divide-y divide-[var(--cs-border)] rounded-xl border border-[var(--cs-border)]">
              {data.items.map((x) => (
                <li key={x.id}>
                  <Link href={adminQuestionPath(x.id)} className="flex items-start gap-3 p-3 hover:bg-black/[0.03] dark:hover:bg-white/5" data-testid="qb-question-row">
                    <span className="mt-0.5 shrink-0 rounded-md bg-[var(--cs-chip,#f4ece6)] px-1.5 py-0.5 text-[0.7rem] font-semibold" lang="ja">
                      {CATEGORY_LABEL[x.category] ?? x.category}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm" lang="ja">{x.preview || "—"}</span>
                      <span className="block text-xs text-[var(--cs-muted)]">
                        {[x.code, x.source_question_number && `#${x.source_question_number}`, x.source_page && `p.${x.source_page}`,
                          x.has_key ? t("qbw.keyed") : t("qbw.noKey"), x.system_owned ? t("qbw.systemOwned") : x.owner_name]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {data && data.total > data.page_size && (
            <div className="flex items-center justify-end gap-2 text-xs">
              <button type="button" className="cs-icon-btn" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label={t("qbw.prev")}>
                <ChevronLeft className="size-4" aria-hidden />
              </button>
              <span className="tabular-nums">{page} / {pages}</span>
              <button type="button" className="cs-icon-btn" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label={t("qbw.next")}>
                <ChevronRight className="size-4" aria-hidden />
              </button>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function HistorySheet({ record, onClose, dateFmt }: { record: QBRecord; onClose: () => void; dateFmt: Intl.DateTimeFormat }) {
  const { t } = useI18n();
  const [hist, setHist] = useState<QBHistory | null>(null);
  useEffect(() => {
    api(`/question-bank/records/${record.id}/history`, qbHistorySchema).then(setHist).catch(() => setHist(null));
  }, [record.id]);
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="manabi-studio w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{t("qbw.historyTitle")}</SheetTitle>
          <SheetDescription>
            {record.name} · {t("qbw.version", { v: record.version })}
          </SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-6">
          <HistoryList hist={hist} dateFmt={dateFmt} />
        </div>
      </SheetContent>
    </Sheet>
  );
}

function HistoryList({ hist, dateFmt }: { hist: QBHistory | null; dateFmt: Intl.DateTimeFormat }) {
  const { t } = useI18n();
  if (!hist) return <Skeleton className="h-24 w-full" />;
  if (!hist.entries.length) return <p className="text-sm text-[var(--cs-muted)]">{t("qbw.historyEmpty")}</p>;
  return (
    <ol className="relative space-y-3 border-l border-[var(--cs-border)] pl-4" data-testid="qb-history">
      {hist.entries.map((e, i) => (
        <li key={`${e.created_at}-${i}`} className="text-sm">
          <span className={cn("absolute -left-[5px] mt-1.5 size-2.5 rounded-full", e.kind === "transfer" ? (e.to_status === "failed" ? "bg-red-500" : "bg-indigo-500") : "bg-[#c98262]")} aria-hidden />
          <p className="font-semibold text-[var(--cs-title)]">
            {t(k(`qbw.act.${e.action}`))}
            {e.destination && ` · ${t(k(`qbw.dest.${e.destination}`))}`}
            {e.version !== null && <span className="ml-1 text-xs font-normal text-[var(--cs-muted)]">v{e.version}</span>}
          </p>
          <p className="text-xs text-[var(--cs-muted)]">
            {dateFmt.format(new Date(e.created_at))}
            {e.actor_name && ` · ${t("qbw.by", { name: e.actor_name })}`}
            {e.to_status && ` · ${t(k(`qbw.status.${e.from_status ?? "not_transferred"}`))} → ${t(k(`qbw.status.${e.to_status}`))}`}
          </p>
          {Object.keys(e.changes).length > 0 && (
            <ul className="mt-1 text-xs text-[var(--cs-text)]">
              {Object.entries(e.changes).map(([key, v]) => (
                <li key={key}>
                  <b>{key}</b>: {Array.isArray(v) ? `${fmt(v[0])} → ${fmt(v[1])}` : fmt(v)}
                </li>
              ))}
            </ul>
          )}
          {e.error && <p className="mt-1 text-xs text-red-700 dark:text-red-300">{e.error}</p>}
        </li>
      ))}
    </ol>
  );
}

function fmt(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (Array.isArray(v)) return v.join(", ") || "—";
  if (typeof v === "number") return String(v);
  return String(v);
}

function TransferDialog({ dest, ids, onClose, onDone }: { dest: Destination; ids: string[]; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  // Satu kunci idempotensi per dialog: klik ganda atau retry jaringan tidak menggandakan transfer
  const [key] = useState(newIdempotencyKey);
  const [pv, setPv] = useState<TransferPreview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const destLabel = t(k(`qbw.dest.${dest}`));
  const loadPreview = useCallback(() => {
    api("/question-bank/transfers/preview", transferPreviewSchema, { method: "POST", body: { record_ids: ids, destination: dest, idempotency_key: key } })
      .then(setPv)
      .catch((e) => setErr(errMsg(e, t("qbw.loadError"))));
  }, [ids, dest, key, t]);
  useEffect(() => {
    loadPreview();
  }, [loadPreview]);
  const ready = pv?.items.filter((i) => i.ok && i.current_status !== "transferred") ?? [];
  const withdrawable = pv?.items.filter((i) => i.current_status === "transferred" || i.current_status === "outdated") ?? [];

  async function run(action: "transfer" | "withdraw") {
    const recordIds = action === "transfer" ? ready.map((i) => i.record_id) : withdrawable.map((i) => i.record_id);
    if (!recordIds.length) return;
    if (action === "withdraw" && !window.confirm(t("qbw.withdrawConfirm", { n: recordIds.length, dest: destLabel }))) return;
    setBusy(true);
    try {
      const out = await api("/question-bank/transfers", transferOutSchema, {
        method: "POST",
        body: { record_ids: recordIds, destination: dest, idempotency_key: `${key}-${action}`, action },
      });
      if (action === "withdraw") toast.success(t("qbw.withdrawn"));
      else if (out.failed) toast.error(t("qbw.transferDone", { ok: out.transferred, failed: out.failed }));
      else toast.success(t("qbw.transferDone", { ok: out.transferred, failed: 0 }));
      onDone();
    } catch (e) {
      toast.error(errMsg(e, t("qbw.loadError")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="manabi-studio sm:max-w-2xl" data-testid="qb-transfer-dialog">
        <DialogHeader>
          <DialogTitle>{t("qbw.confirmTitle", { dest: destLabel })}</DialogTitle>
          <DialogDescription>{dest === "learning_material" ? t("qbw.confirmLM") : t("qbw.confirmML")}</DialogDescription>
        </DialogHeader>
        {err ? (
          <p role="alert" className="text-sm text-red-700">
            {err}
          </p>
        ) : !pv ? (
          <Skeleton className="h-32 w-full" />
        ) : (
          <>
            <p className="text-sm font-semibold" aria-live="polite">
              {t("qbw.previewReady", { ready: pv.ready, blocked: pv.blocked, q: pv.total_questions })}
            </p>
            <ul className="max-h-[26rem] space-y-2 overflow-y-auto pr-1">
              {pv.items.map((i) => (
                <li key={i.record_id} className={cn("rounded-xl border p-2.5 text-sm", i.ok ? "border-[var(--cs-border)]" : "border-red-200 bg-red-50/60 dark:bg-red-900/10")}>
                  <p className="flex flex-wrap items-center gap-2">
                    {i.ok ? <Check className="size-4 text-emerald-700" aria-hidden /> : <CircleAlert className="size-4 text-red-700" aria-hidden />}
                    <b className="min-w-0 flex-1 truncate">{i.name}</b>
                    {i.jlpt_level ? <span className="cs-level-tag">N{i.jlpt_level}</span> : null}
                    <span lang="ja" className="text-xs">
                      {i.learning_groups.map((g) => GROUP_JA[g]).join("、")}
                    </span>
                    <span className="text-xs tabular-nums">{t("mla.q", { n: i.question_count })}</span>
                    <span className="text-xs text-[var(--cs-muted)]">{t(k(`qbw.status.${i.current_status}`))}</span>
                  </p>
                  {i.warnings.length > 0 && (
                    <ul className="mt-1 list-inside list-disc text-xs text-[var(--cs-muted)]">
                      {i.warnings.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  )}
                  {dest === "learning_material" && !i.ok && i.needs_level && <LevelFix recordId={i.record_id} onDone={loadPreview} />}
                  {dest === "learning_material" && !i.ok && i.blocking_pages.length > 0 && (
                    <PagesAckFix recordId={i.record_id} groups={i.blocking_pages} onDone={loadPreview} />
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        <DialogFooter className="gap-2">
          {withdrawable.length > 0 && (
            <button type="button" className="cs-ghost mr-auto" disabled={busy} onClick={() => void run("withdraw")}>
              <Undo2 className="size-4" aria-hidden /> {t("qbw.withdraw", { dest: destLabel })} ({withdrawable.length})
            </button>
          )}
          <button type="button" className="cs-ghost" onClick={onClose}>
            {t("qbw.cancel")}
          </button>
          <button type="button" className="cs-primary" disabled={busy || ready.length === 0} onClick={() => void run("transfer")} data-testid="qb-transfer-confirm">
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {t("qbw.confirmBtn", { n: ready.length })}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Isi level JLPT langsung dari dialog transfer (level tidak pernah ditebak dari nama file). */
function LevelFix({ recordId, onDone }: { recordId: string; onDone: () => void }) {
  const { t } = useI18n();
  const [level, setLevel] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!level) return;
    setBusy(true);
    try {
      await api(`/question-bank/records/${recordId}`, qbRecordSchema, { method: "PATCH", body: { jlpt_level: Number(level) } });
      toast.success(t("qbw.fix.levelDone"));
      onDone();
    } catch (e) {
      toast.error(errMsg(e, t("qbw.loadError")));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-2 rounded-lg border border-[var(--cs-border)] bg-white/70 p-2.5 dark:bg-white/5" data-testid="qb-fix-level">
      <p className="text-xs font-semibold">{t("qbw.fix.levelTitle")}</p>
      <p className="text-xs text-[var(--cs-muted)]">{t("qbw.fix.levelHint")}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <NativeSelect value={level} onChange={(e) => setLevel(e.target.value)} aria-label={t("qbw.fix.levelPick")} className="w-40">
          <option value="">{t("qbw.fix.levelPick")}</option>
          {[5, 4, 3, 2, 1].map((l) => (
            <option key={l} value={l}>
              N{l}
            </option>
          ))}
        </NativeSelect>
        <button type="button" className="cs-ghost" disabled={busy || !level} onClick={() => void save()}>
          {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
          {t("qbw.fix.levelBtn")}
        </button>
      </div>
    </div>
  );
}

/** Acknowledge halaman gagal/terlewat dengan sadar: alasan wajib + konfirmasi, tercatat di audit log. Gate tetap ada. */
function PagesAckFix({ recordId, groups, onDone }: { recordId: string; groups: { title: string; pages: number[] }[]; onDone: () => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const n = groups.reduce((a, g) => a + g.pages.length, 0);
  const short = note.trim().length < 10;
  async function submit() {
    if (short || !confirm) return;
    setBusy(true);
    try {
      await api(`/question-bank/records/${recordId}/acknowledge-pages`, transferPreviewSchema, { method: "POST", body: { note: note.trim(), confirm } });
      toast.success(t("qbw.fix.ackDone"));
      onDone();
    } catch (e) {
      toast.error(errMsg(e, t("qbw.loadError")));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50/70 p-2.5 dark:bg-amber-900/10" data-testid="qb-fix-pages">
      <p className="text-xs font-semibold">{t("qbw.fix.ackTitle")}</p>
      <ul className="mt-0.5 text-xs">
        {groups.map((g) => (
          <li key={g.title}>
            <b>{g.title}</b>: {t("qbw.fix.page", { pages: g.pages.join(", ") })}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-[var(--cs-muted)]">{t("qbw.fix.ackHint")}</p>
      {!open ? (
        <button type="button" className="cs-ghost mt-2" onClick={() => setOpen(true)} data-testid="qb-fix-pages-open">
          {t("qbw.fix.ackOpen")}
        </button>
      ) : (
        <div className="mt-2 grid gap-2">
          <label className="grid gap-1">
            <span className="text-xs font-semibold">{t("qbw.fix.ackReason")}</span>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={300} placeholder={t("qbw.fix.ackPlaceholder")} />
            {note.length > 0 && short && <span className="text-xs text-red-700">{t("qbw.fix.ackShort")}</span>}
          </label>
          <label className="flex items-start gap-2 text-xs">
            <input type="checkbox" className="mt-0.5" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
            <span>{t("qbw.fix.ackConfirm")}</span>
          </label>
          <div>
            <button type="button" className="cs-primary" disabled={busy || short || !confirm} onClick={() => void submit()} data-testid="qb-fix-pages-submit">
              {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {t("qbw.fix.ackBtn", { n })}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Hapus record Question Bank: pratinjau dampak, konfirmasi, cabut dari Learning Material bila perlu. File di
 * storage hanya dihapus bila tidak dipakai materi/soal lain, dan baru setelah database berhasil diubah. */
function DeleteDialog({ record, onClose, onDone }: { record: QBRecord; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const [pv, setPv] = useState<DeletePreview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const [withdraw, setWithdraw] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api(`/question-bank/records/${record.id}/delete-preview`, deletePreviewSchema)
      .then(setPv)
      .catch((e) => setErr(errMsg(e, t("qbw.loadError"))));
  }, [record.id, t]);
  const ok = !!pv && pv.can_delete && sure && (!pv.requires_withdraw || withdraw);
  async function run() {
    if (!ok) return;
    setBusy(true);
    try {
      const out = await api(`/question-bank/records/${record.id}`, deleteRecordOutSchema, { method: "DELETE", body: { confirm: true, withdraw } });
      if (out.files_failed.length) toast.error(t("qbw.del.partial", { n: out.files_failed.length }));
      else toast.success(t("qbw.del.done", { name: out.name }));
      onDone();
    } catch (e) {
      toast.error(errMsg(e, t("qbw.loadError")));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="manabi-studio sm:max-w-xl" data-testid="qb-delete-dialog">
        <DialogHeader>
          <DialogTitle>{t("qbw.del.title", { name: record.name })}</DialogTitle>
          <DialogDescription>{t("qbw.del.desc")}</DialogDescription>
        </DialogHeader>
        {err ? (
          <p role="alert" className="text-sm text-red-700">
            {err}
          </p>
        ) : !pv ? (
          <Skeleton className="h-28 w-full" />
        ) : (
          <div className="grid gap-3 text-sm">
            <ul className="grid gap-1 rounded-xl border border-[var(--cs-border)] p-3 text-xs">
              <li>{t("qbw.del.questions", { n: pv.question_count })}</li>
              <li>
                {t("qbw.dest.learning_material")}: {t(k(`qbw.status.${pv.learning_material}`))} · {t("qbw.dest.media_library")}: {t(k(`qbw.status.${pv.media_library}`))}
              </li>
              <li>{t("qbw.del.usage", { s: pv.sessions, a: pv.answers, b: pv.bookmarks })}</li>
            </ul>
            {pv.files.length > 0 && (
              <div className="text-xs">
                <p className="cs-label mb-1 text-xs!">{t("qbw.del.files")}</p>
                <ul className="grid gap-0.5">
                  {pv.files.map((f) => (
                    <li key={f.id} className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate">{f.name}</span>
                      <span className={f.shared ? "text-[var(--cs-muted)]" : "font-semibold text-red-700"}>{f.shared ? t("qbw.del.kept") : t("qbw.del.removed")}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {pv.blockers.length > 0 && (
              <ul className="list-inside list-disc rounded-xl border border-red-200 bg-red-50/60 p-2.5 text-xs text-red-800 dark:bg-red-900/10" role="alert">
                {pv.blockers.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            )}
            {pv.warnings.length > 0 && (
              <ul className="list-inside list-disc text-xs text-[var(--cs-muted)]">
                {pv.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
            {pv.can_delete && pv.requires_withdraw && (
              <label className="flex items-start gap-2 text-xs">
                <input type="checkbox" className="mt-0.5" checked={withdraw} onChange={(e) => setWithdraw(e.target.checked)} />
                <span>{t("qbw.del.withdraw")}</span>
              </label>
            )}
            {pv.can_delete && (
              <label className="flex items-start gap-2 text-xs">
                <input type="checkbox" className="mt-0.5" checked={sure} onChange={(e) => setSure(e.target.checked)} data-testid="qb-delete-sure" />
                <span>{t("qbw.del.sure")}</span>
              </label>
            )}
          </div>
        )}
        <DialogFooter className="gap-2">
          <button type="button" className="cs-ghost" onClick={onClose}>
            {t("qbw.cancel")}
          </button>
          <button type="button" className="cs-primary bg-red-700! hover:bg-red-800!" disabled={busy || !ok} onClick={() => void run()} data-testid="qb-delete-confirm">
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Trash2 className="size-4" aria-hidden />}
            {t("qbw.del.btn")}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
