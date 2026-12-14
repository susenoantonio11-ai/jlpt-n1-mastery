"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ArrowRight,
  Check,
  ChevronRight,
  Clock3,
  CloudUpload,
  Download,
  Eye,
  FileText,
  FolderOpen,
  Images,
  Laptop,
  Layers3,
  ListChecks,
  Loader2,
  Play,
  RotateCw,
  ScanText,
  Settings2,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { LanguageSelect } from "@/components/auth/language-select";
import { BrushLine, VkOrnaments } from "@/components/cards/vk-dashboard";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FolderSelect } from "@/components/media/folder-select";
import { NativeSelect } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { I18nProvider, INTL_LOCALE, useI18n, type I18nKey, type TVars } from "@/lib/i18n/auth-i18n";
import { cn } from "@/lib/utils";
import {
  ACTIVE_STATUSES,
  documentSchema,
  formatBytes,
  importConfigSchema,
  importSummarySchema,
  JOB_STATUS_LABEL,
  jobSchema,
  type ImportConfig,
  type ImportDocument,
  type ImportSummary,
} from "@/lib/import-schemas";
import { grammarJobSchema, type GrammarJob } from "@/lib/grammar-schemas";
import { meSchema, uploadDirect, uploadViaBlob } from "@/lib/document-upload";
import { extOf, MIME_BY_EXT } from "@/lib/upload-types";
import { z } from "zod";

type Tab = "import" | "history" | "results" | "settings";
const TABS: { id: Tab; icon: typeof CloudUpload }[] = [
  { id: "import", icon: CloudUpload },
  { id: "history", icon: Clock3 },
  { id: "results", icon: Layers3 },
  { id: "settings", icon: Settings2 },
];

type Staged = { key: string; file: File; error?: string };
type UploadItem = {
  key: string;
  name: string;
  size: number;
  status: "uploading" | "done" | "error";
  pct: number;
  note?: string;
  docId?: string;
};

/** Preferensi ekstraksi, disimpan di browser ini (bukan di server). */
type Prefs = { questions: boolean; grammar: boolean; useAi: boolean; vision: boolean; folder: string };
const PREFS_KEY = "manabi.import.prefs.v1";
const DEFAULT_PREFS: Prefs = { questions: true, grammar: false, useAi: true, vision: false, folder: "" };

function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    return raw ? { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<Prefs>) } : DEFAULT_PREFS;
  } catch {
    return DEFAULT_PREFS;
  }
}

/** Teks halaman dari kamus i18n (namespace imp) plus format angka/tanggal sesuai bahasa. */
function useImpT() {
  const { t, locale } = useI18n();
  const intl = INTL_LOCALE[locale];
  return {
    t: (key: string, vars?: TVars) => t(`imp.${key}` as I18nKey, vars),
    locale,
    num: (n: number) => n.toLocaleString(intl),
    date: (iso: string) =>
      new Date(iso).toLocaleString(intl, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }),
  };
}

export function ImportCenter() {
  return (
    <I18nProvider>
      <ImportCenterInner />
    </I18nProvider>
  );
}

function ImportCenterInner() {
  const { t } = useImpT();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tabParam = params.get("tab");
  const tab: Tab = TABS.some((t) => t.id === tabParam) ? (tabParam as Tab) : "import";
  const [folderId, setFolderId] = useState(params.get("folder") ?? "");
  const [folderName, setFolderName] = useState<string | null>(null);
  const [onlyFolder, setOnlyFolder] = useState(!!params.get("folder"));
  const [allFolders, setAllFolders] = useState<{ id: string; path: string }[]>([]);
  const wantedDoc = params.get("doc");
  const [config, setConfig] = useState<ImportConfig | null>(null);
  const [docs, setDocs] = useState<ImportDocument[] | null>(null);
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [grammarJobs, setGrammarJobs] = useState<GrammarJob[]>([]);
  const [staged, setStaged] = useState<Staged[]>([]);
  const [queue, setQueue] = useState<UploadItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [imageOnly, setImageOnly] = useState(false);
  const [processDoc, setProcessDoc] = useState<ImportDocument | null>(null);
  const [deleteDoc, setDeleteDoc] = useState<ImportDocument | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [prefs, setPrefsState] = useState<Prefs>(DEFAULT_PREFS);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const p = loadPrefs();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- preferensi hanya ada di localStorage (klien)
    setPrefsState(p);
    if (!params.get("folder") && p.folder) setFolderId(p.folder);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- hanya sekali saat halaman dibuka
  }, []);

  function setPrefs(patch: Partial<Prefs>) {
    setPrefsState((old) => {
      const next = { ...old, ...patch };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        /* penyimpanan browser penuh atau diblokir: preferensi hanya berlaku di sesi ini */
      }
      return next;
    });
  }

  function goTab(t: Tab) {
    const q = new URLSearchParams(params.toString());
    q.delete("doc");
    if (t === "import") q.delete("tab");
    else q.set("tab", t);
    const s = q.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  }

  const reload = useCallback(async () => {
    try {
      const [c, d, f, s, g] = await Promise.all([
        api("/imports/config", importConfigSchema),
        api("/imports/documents", z.array(documentSchema)),
        api("/media/folders", z.array(z.object({ id: z.string(), path: z.string() }))).catch(() => []),
        api("/imports/summary", importSummarySchema).catch(() => null),
        api("/grammar/imports/jobs", z.array(grammarJobSchema)).catch(() => [] as GrammarJob[]),
      ]);
      setConfig(c);
      setDocs(d);
      setAllFolders(f);
      setSummary(s);
      setGrammarJobs(g);
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Gagal memuat data import");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- memuat data awal dari API
    void reload();
  }, [reload]);

  // Dibuka dari Media Library (?doc=): langsung lanjutkan dokumen itu
  const handledDoc = useRef(false);
  useEffect(() => {
    if (!wantedDoc || !docs || handledDoc.current) return;
    handledDoc.current = true;
    const d = docs.find((x) => x.id === wantedDoc);
    if (!d) return;
    const job = d.latest_job;
    if (job && job.status !== "cancelled" && job.status !== "failed") router.push(`/import/jobs/${job.id}`);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- membuka dialog proses untuk dokumen dari tautan
    else setProcessDoc(d);
  }, [wantedDoc, docs, router]);

  async function moveDoc(d: ImportDocument, target: string) {
    try {
      await api(`/imports/documents/${d.id}`, documentSchema, {
        method: "PATCH",
        body: { folder_id: target || null, move_questions: true },
      });
      toast.success(target ? "Dokumen dan soalnya dipindah ke folder" : "Dokumen dikeluarkan dari folder");
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal memindahkan");
    }
  }

  const shownDocs = docs && onlyFolder && folderId ? docs.filter((d) => d.folder_id === folderId) : docs;
  const grammarByDoc = new Map<string, GrammarJob>();
  for (const g of grammarJobs) {
    const old = grammarByDoc.get(g.document_id);
    if (!old || old.created_at < g.created_at) grammarByDoc.set(g.document_id, g);
  }

  /** Pilih file: hanya diperiksa dan dimasukkan ke daftar, belum diupload. */
  function stageFiles(list: FileList | File[]) {
    if (!config) return;
    const files = Array.from(list);
    if (!files.length) return;
    const added: Staged[] = files.map((f, i) => {
      const ext = extOf(f.name);
      let error: string | undefined;
      if (!config.accepted_extensions.includes(ext)) error = "Format tidak didukung";
      else if (f.size > config.max_upload_mb * 1024 * 1024) error = `Lebih dari ${config.max_upload_mb} MB`;
      else if (f.size === 0) error = "File kosong";
      return { key: `${Date.now()}-${i}-${f.name}`, file: f, error };
    });
    setStaged((old) => {
      const keep = added.filter((a) => !old.some((o) => o.file.name === a.file.name && o.file.size === a.file.size));
      return [...old, ...keep].slice(0, 30);
    });
  }

  function patchItem(key: string, patch: Partial<UploadItem>) {
    setQueue((q) => q.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  }

  async function startImport() {
    if (!config) return;
    if (!folderId) {
      toast.error("Pilih atau buat folder dulu agar soal hasil import tersimpan rapi.");
      return;
    }
    if (config.upload_mode === "unavailable") {
      toast.error("Upload belum tersedia: penyimpanan file belum terhubung.");
      return;
    }
    const ready = staged.filter((s) => !s.error);
    if (!ready.length) return;
    setUploading(true);
    setStaged((old) => old.filter((s) => s.error));
    setQueue((q) => [...ready.map((s) => ({ key: s.key, name: s.file.name, size: s.file.size, status: "uploading" as const, pct: 0 })), ...q].slice(0, 30));
    let userId: string | null = null;
    if (config.upload_mode === "blob") {
      try {
        userId = (await api("/users/me", meSchema)).id;
      } catch {
        toast.error("Sesi login berakhir. Silakan login ulang.");
        setUploading(false);
        return;
      }
    }
    const uploaded: string[] = [];
    for (const s of ready) {
      try {
        const doc =
          config.upload_mode === "blob" && userId
            ? await uploadViaBlob(s.file, userId, folderId, (pct) => patchItem(s.key, { pct }))
            : await uploadDirect(s.file, folderId);
        patchItem(s.key, { status: "done", pct: 100, docId: doc.id, note: doc.duplicate ? "File yang sama sudah pernah diupload" : undefined });
        uploaded.push(doc.id);
      } catch (e) {
        patchItem(s.key, { status: "error", note: e instanceof Error ? e.message : "Upload gagal" });
      }
    }
    setUploading(false);
    const list = await api("/imports/documents", z.array(documentSchema)).catch(() => null);
    await reload();
    // Satu file: langsung buka langkah proses (konfirmasi hak pakai dan izin AI tetap wajib).
    if (uploaded.length === 1 && list) {
      const d = list.find((x) => x.id === uploaded[0]);
      if (d && !d.latest_job && (prefs.questions || prefs.grammar)) setProcessDoc(d);
    }
  }

  async function confirmDelete() {
    if (!deleteDoc) return;
    try {
      await api(`/imports/documents/${deleteDoc.id}`, null, { method: "DELETE" });
      toast.success("Dokumen dihapus. Soal yang sudah disimpan tetap ada di Question Bank.");
      setQueue((q) => q.filter((x) => x.docId !== deleteDoc.id));
      setDeleteDoc(null);
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menghapus");
    }
  }

  function openPicker(images: boolean) {
    setImageOnly(images);
    // accept diganti dulu, baru dialog file dibuka
    setTimeout(() => inputRef.current?.click(), 0);
  }

  const accept = imageOnly
    ? ".jpg,.jpeg,.png"
    : (config?.accepted_extensions ?? Object.keys(MIME_BY_EXT)).map((e) => `.${e}`).join(",");

  const rowProps = {
    folders: allFolders,
    grammarByDoc,
    onMove: (d: ImportDocument, t: string) => void moveDoc(d, t),
    onProcess: (d: ImportDocument) => setProcessDoc(d),
    onDelete: (d: ImportDocument) => setDeleteDoc(d),
    onOpenJob: (id: string) => router.push(`/import/jobs/${id}`),
  };

  return (
    <div className="manabi-glass manabi-omatsuri manabi-yuki manabi-import relative" data-testid="import-page">
      <SceneBackdrop theme="winter-village" />
      <VkOrnaments />
      <div className="mx-auto w-full max-w-[var(--di-content-max-width)] pb-10">
        {/* 40% atas: pemandangan desa salju, judul duduk di dasarnya */}
        <header className="manabi-import-hero pb-5">
          <div className="mb-auto flex justify-end pb-4">
            <LanguageSelect />
          </div>
          <div className="di-hero-glow w-fit max-w-full min-w-0">
            <div className="flex items-center gap-4">
              <span
                aria-hidden
                className="vk-red grid size-16 shrink-0 place-items-center rounded-2xl text-white sm:size-[72px]"
              >
                <FolderOpen className="size-8 sm:size-9" />
              </span>
              <div className="min-w-0">
                <h1 className="font-serif text-3xl leading-tight font-semibold text-[var(--di-title)] sm:text-[42px]">{t("title")}</h1>
                <p lang="ja" data-testid="import-title-ja" className="flex items-center gap-3 text-[var(--di-accent)]">
                  <span className="font-serif-jp text-base tracking-[0.06em] whitespace-nowrap sm:text-xl sm:tracking-[0.12em]">{t("titleJa")}</span>
                  <BrushLine className="hidden h-3 w-32 shrink-0 sm:block" />
                </p>
              </div>
            </div>
            <p className="mt-2.5 max-w-2xl text-sm font-medium text-[var(--di-text)]">{t("subtitle")}</p>
          </div>
        </header>

        <nav className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:gap-2.5" role="tablist" aria-label={t("tabsLabel")}>
          {TABS.map((tb) => {
            const active = tb.id === tab;
            return (
              <button
                key={tb.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => goTab(tb.id)}
                className={cn(
                  "inline-flex items-center justify-center gap-2 rounded-full border px-3 py-2.5 text-[12px] font-semibold transition-colors sm:min-w-[190px] sm:px-5 sm:text-[13px]",
                  active
                    ? "vk-red border-transparent text-white"
                    : "border-[#f1d6cb] bg-white/85 text-[#5a3a40] shadow-sm hover:bg-white dark:border-white/10 dark:bg-white/5 dark:text-white/80",
                )}
              >
                <tb.icon className="size-4" /> {t(`tab_${tb.id}`)}
              </button>
            );
          })}
        </nav>

        {loadError && (
          <Alert variant="destructive" className="mb-4">
            <AlertTitle>{t("loadFail")}</AlertTitle>
            <AlertDescription>
              {loadError}
              <Button size="sm" variant="outline" className="mt-2 w-fit" onClick={() => void reload()}>
                <RotateCw /> {t("retry")}
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {config?.upload_mode === "unavailable" && (
          <Alert variant="destructive" className="mb-4">
            <AlertTitle>{t("storageTitle")}</AlertTitle>
            <AlertDescription>{t("storageBody")}</AlertDescription>
          </Alert>
        )}

        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          accept={accept}
          onChange={(e) => {
            if (e.target.files) stageFiles(e.target.files);
            e.target.value = "";
          }}
        />

        {tab === "import" && (
          <>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)_minmax(0,1fr)]">
              <section className="yuki-glass min-w-0 p-4 sm:p-5 md:col-span-2 xl:col-span-1" aria-label={t("uploadLabel")}>
                <div className="mb-3 flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                  <label htmlFor="import-folder" className="shrink-0 text-[13px] font-semibold">
                    {t("folder")}
                  </label>
                  <div className="min-w-0 flex-1">
                    <FolderSelect
                      id="import-folder"
                      value={folderId}
                      emptyLabel={t("folderPick")}
                      onChange={(v, o) => {
                        setFolderId(v);
                        setFolderName(o?.path ?? null);
                      }}
                    />
                  </div>
                </div>
                <div
                  role="button"
                  tabIndex={0}
                  aria-label={t("dropLabel")}
                  onClick={() => openPicker(false)}
                  onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && openPicker(false)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    stageFiles(e.dataTransfer.files);
                  }}
                  className={cn(
                    "flex min-h-[210px] cursor-pointer flex-col items-center justify-center gap-1 rounded-[17px] border-[1.5px] border-dashed px-4 py-6 text-center transition-colors",
                    dragging
                      ? "border-[#bf5155] bg-[#fff5ef]/90 dark:bg-white/10"
                      : "border-[#be5b5b]/40 bg-[linear-gradient(135deg,rgb(255_251_247/0.75),rgb(250_235_233/0.5))] hover:border-[#bf5155]/70 dark:bg-white/[0.03] dark:bg-none",
                  )}
                >
                  <CloudUpload className="mb-1 size-12 text-[#bd252d]" strokeWidth={1.6} />
                  <p className="text-[17px] font-bold">{t("dropTitle")}</p>
                  <p className="text-muted-foreground text-[13px]">{t("dropHint")}</p>
                  <span className="mt-3 inline-flex items-center gap-2 vk-red rounded-full px-7 py-2.5 text-[13px] font-bold text-white">
                    <Upload className="size-4" /> {t("chooseFile")}
                  </span>
                  <p className="text-muted-foreground mt-3 text-[11px]">{t("formats")}</p>
                  <p className="text-muted-foreground text-[11px]">
                    {t("limits", { mb: config?.max_upload_mb ?? 25, pages: config?.max_pages ?? 60 })}
                  </p>
                </div>

                {staged.length > 0 && (
                  <div className="mt-3" aria-label={t("stagedLabel")}>
                    <div className="mb-1.5 flex items-center justify-between text-[12px]">
                      <strong>{t("stagedCount", { n: staged.length })}</strong>
                      <button type="button" className="font-semibold text-[#bd252d]" onClick={() => setStaged([])}>
                        {t("clearAll")}
                      </button>
                    </div>
                    <ul className="space-y-1.5">
                      {staged.map((s) => (
                        <li key={s.key} className="yuki-soft flex items-center gap-2.5 rounded-[11px] px-3 py-2 text-[12px]">
                          <FileText className="size-4 shrink-0 text-[#b83c43]" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-semibold">{s.file.name}</span>
                            <span className="text-muted-foreground">
                              {extOf(s.file.name).toUpperCase()} · {formatBytes(s.file.size)}
                            </span>
                          </span>
                          {s.error ? (
                            <span className="text-destructive shrink-0 text-[11px] font-semibold">{s.error}</span>
                          ) : (
                            <span className="shrink-0 text-[11px] font-semibold text-[#43835e]">
                              <Check className="inline size-3.5" /> {t("ready")}
                            </span>
                          )}
                          <button
                            type="button"
                            aria-label={t("removeStaged", { name: s.file.name })}
                            className="text-muted-foreground hover:text-foreground shrink-0 rounded p-0.5"
                            onClick={() => setStaged((old) => old.filter((x) => x.key !== s.key))}
                          >
                            <X className="size-4" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {queue.length > 0 && (
                  <ul className="mt-3 space-y-1.5" aria-label={t("queueLabel")}>
                    {queue.map((q) => {
                      const doc = q.docId ? docs?.find((d) => d.id === q.docId) : undefined;
                      return (
                        <li key={q.key} className="yuki-soft flex flex-wrap items-center gap-2.5 rounded-[11px] px-3 py-2 text-[12px]">
                          <FileText className="text-muted-foreground size-4 shrink-0" />
                          <span className="min-w-0 flex-1 truncate font-medium">{q.name}</span>
                          <span className="text-muted-foreground shrink-0">{formatBytes(q.size)}</span>
                          {q.status === "uploading" && (
                            <span className="flex w-28 items-center gap-2">
                              <Progress value={q.pct} />
                              <Loader2 className="size-4 animate-spin" />
                            </span>
                          )}
                          {q.status === "error" && <span className="text-destructive font-semibold">{q.note}</span>}
                          {q.status === "done" && (
                            <>
                              <span className="font-semibold text-[#43835e]">{q.note ?? t("uploaded")}</span>
                              {doc && !doc.latest_job && (
                                <>
                                  <Button size="sm" className="h-7" onClick={() => setProcessDoc(doc)}>
                                    <Play /> {t("process")}
                                  </Button>
                                  <Button size="sm" variant="ghost" className="h-7" onClick={() => setDeleteDoc(doc)}>
                                    {t("cancelUpload")}
                                  </Button>
                                </>
                              )}
                            </>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}

                <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <span className="text-muted-foreground text-[11.5px]">
                    {folderId ? t("folderInto", { name: folderName ?? t("thisFolder") }) : t("folderFirst")}
                  </span>
                  <Button
                    onClick={() => void startImport()}
                    disabled={!folderId || uploading || !staged.some((s) => !s.error) || config?.upload_mode === "unavailable"}
                    className="rounded-[11px]"
                  >
                    {uploading ? <Loader2 className="animate-spin" /> : <Upload />} {t("start")}
                  </Button>
                </div>
              </section>

              <section className="yuki-glass min-w-0 p-4" aria-label={t("sources")}>
                <PanelTitle icon={FolderOpen}>{t("sources")}</PanelTitle>
                <div className="space-y-2">
                  <SourceButton icon={Laptop} title={t("src_device")} hint={t("src_device_h")} onClick={() => openPicker(false)} />
                  <SourceButton
                    icon={Images}
                    title={t("src_media")}
                    hint={t("src_media_h")}
                    href={folderId ? `/media?folder=${folderId}` : "/media"}
                  />
                  <SourceButton
                    icon={ListChecks}
                    title={t("src_qb")}
                    hint={t("src_qb_h")}
                    href={folderId ? `/questions?folder=${folderId}` : "/questions"}
                  />
                  <SourceButton
                    icon={ScanText}
                    title={t("src_ocr")}
                    hint={config && !config.ai_configured ? t("needAi") : t("src_ocr_h")}
                    onClick={() => openPicker(true)}
                  />
                </div>
              </section>

              <section className="yuki-glass min-w-0 p-4" aria-label={t("features")}>
                <PanelTitle icon={Sparkles}>{t("features")}</PanelTitle>
                <FeatureToggles prefs={prefs} setPrefs={setPrefs} config={config} />
              </section>
            </div>

            <StatsRow summary={summary} loading={!summary && !loadError} />

            <section className="yuki-glass p-4 sm:p-5" aria-label={t("recentLabel")}>
              <div className="mb-3 flex items-center justify-between gap-3">
                <PanelTitle icon={Clock3} className="mb-0">
                  {t("recent")}
                </PanelTitle>
                <button
                  type="button"
                  onClick={() => goTab("history")}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/90 px-4 whitespace-nowrap py-1.5 text-[12.5px] font-bold text-[#bd252d] shadow-sm hover:bg-white dark:bg-white/10"
                >
                  {t("seeAll")} <ArrowRight className="size-4" />
                </button>
              </div>
              <HistoryTable docs={docs?.slice(0, 5) ?? null} loading={docs === null && !loadError} {...rowProps} />
            </section>
          </>
        )}

        {tab === "history" && (
          <section className="yuki-glass p-4 sm:p-5" aria-label={t("fullLabel")}>
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <PanelTitle icon={Clock3} className="mb-0">
                {t("tab_history")}
              </PanelTitle>
              {docs && <span className="text-muted-foreground text-xs">{t("docCount", { n: docs.length })}</span>}
              <div className="flex flex-1 flex-wrap items-center justify-end gap-3">
                <div className="w-full sm:w-64">
                  <FolderSelect
                    value={folderId}
                    emptyLabel={t("allFolders")}
                    allowCreate={false}
                    onChange={(v, o) => {
                      setFolderId(v);
                      setFolderName(o?.path ?? null);
                      setOnlyFolder(!!v);
                    }}
                  />
                </div>
              </div>
            </div>
            <HistoryTable docs={shownDocs} loading={docs === null && !loadError} full {...rowProps} />
          </section>
        )}

        {tab === "results" && (
          <ResultsPanel docs={docs} grammarByDoc={grammarByDoc} loading={docs === null && !loadError} onOpenJob={rowProps.onOpenJob} />
        )}

        {tab === "settings" && <SettingsPanel prefs={prefs} setPrefs={setPrefs} config={config} />}
      </div>

      {config && (
        <ProcessDialog
          key={processDoc?.id ?? "none"}
          doc={processDoc}
          config={config}
          prefs={prefs}
          onClose={() => setProcessDoc(null)}
          onStarted={(path) => router.push(path)}
        />
      )}

      <Dialog open={!!deleteDoc} onOpenChange={(o) => !o && setDeleteDoc(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("delTitle")}</DialogTitle>
            <DialogDescription>{t("delBody", { name: deleteDoc?.original_filename ?? "" })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteDoc(null)}>
              {t("cancel")}
            </Button>
            <Button variant="destructive" onClick={() => void confirmDelete()}>
              <Trash2 /> {t("delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function PanelTitle({ icon: Icon, children, className }: { icon: typeof Clock3; children: React.ReactNode; className?: string }) {
  return (
    <h2 className={cn("mb-3 flex items-center gap-2 text-[16px] font-bold text-[#a3172a] dark:text-[#ffb3b9]", className)}>
      <Icon className="size-5" /> {children}
    </h2>
  );
}

function SourceButton({
  icon: Icon,
  title,
  hint,
  href,
  onClick,
}: {
  icon: typeof Laptop;
  title: string;
  hint: string;
  href?: string;
  onClick?: () => void;
}) {
  const inner = (
    <>
      <span className="yuki-tint grid size-9 shrink-0 place-items-center rounded-[10px]">
        <Icon className="size-[18px]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-semibold">{title}</span>
        <span className="text-muted-foreground block truncate text-[11px]">{hint}</span>
      </span>
      <ChevronRight className="text-muted-foreground size-4 shrink-0" />
    </>
  );
  const cls =
    "yuki-soft flex w-full items-center gap-2.5 rounded-[12px] px-2.5 py-2 text-left transition-colors hover:border-[#bd252d]/40 hover:bg-[#fff5f0]/90 dark:hover:bg-white/10";
  return href ? (
    <Link href={href} className={cls}>
      {inner}
    </Link>
  ) : (
    <button type="button" onClick={onClick} className={cls}>
      {inner}
    </button>
  );
}

function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        checked ? "bg-[#bd4148]" : "bg-[#d9cdca] dark:bg-white/20",
      )}
    >
      <span className={cn("absolute top-[3px] left-[3px] size-3.5 rounded-full bg-white shadow transition-transform", checked && "translate-x-4")} />
    </button>
  );
}

function FeatureRow({ title, hint, control }: { title: string; hint: string; control: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 py-1.5">
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium">{title}</span>
        <span className="text-muted-foreground block text-[10.5px] leading-snug">{hint}</span>
      </span>
      {control}
    </div>
  );
}

function AutoMark() {
  const { t } = useImpT();
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[#bd252d]" title={t("always")} aria-label={t("always")}>
      <Check className="size-4" />
    </span>
  );
}

function FeatureToggles({ prefs, setPrefs, config }: { prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void; config: ImportConfig | null }) {
  const { t } = useImpT();
  const ai = !!config?.ai_configured;
  return (
    <div className="divide-border/60 divide-y">
      <FeatureRow
        title={t("f_q")}
        hint={t("f_q_h")}
        control={<Switch checked={prefs.questions} onChange={(v) => setPrefs({ questions: v })} label={t("f_q")} />}
      />
      <FeatureRow title={t("f_v")} hint={t("f_v_h")} control={<AutoMark />} />
      <FeatureRow title={t("f_k")} hint={t("f_k_h")} control={<AutoMark />} />
      <FeatureRow
        title={t("f_g")}
        hint={ai ? t("f_g_h") : t("needAi")}
        control={<Switch checked={prefs.grammar && ai} onChange={(v) => setPrefs({ grammar: v })} label={t("f_g")} disabled={!ai} />}
      />
      <FeatureRow title={t("f_s")} hint={t("f_s_h")} control={<AutoMark />} />
    </div>
  );
}

function StatsRow({ summary, loading }: { summary: ImportSummary | null; loading: boolean }) {
  const { t, num } = useImpT();
  const items = [
    { label: t("s_docs"), value: summary?.total_documents, week: summary?.documents_week, unit: "", icon: <FileText className="size-6" />, tone: "text-[#bd252d]" },
    { label: t("s_q"), value: summary?.questions_extracted, week: summary?.questions_week, unit: t("u_q"), icon: <ListChecks className="size-6" />, tone: "text-[#bd252d]" },
    { label: t("s_v"), value: summary?.vocabulary_added, week: summary?.vocabulary_week, unit: t("u_v"), icon: <span className="font-serif-jp text-[24px] leading-none">あ</span>, tone: "text-[#bd252d]" },
    { label: t("s_k"), value: summary?.kanji_added, week: summary?.kanji_week, unit: t("u_k"), icon: <span className="font-serif-jp text-[24px] leading-none">漢</span>, tone: "text-[#bd252d]" },
  ];
  return (
    <div className="my-4 grid grid-cols-2 gap-2.5 sm:gap-4 xl:grid-cols-4" aria-label={t("statsLabel")} data-testid="import-stats">
      {items.map((it) => (
        <article key={it.label} className="yuki-glass flex min-h-[92px] items-center gap-3 p-3 sm:min-h-[104px] sm:gap-4 sm:p-4">
          <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl bg-white/85 shadow-sm sm:size-14 dark:bg-white/10", it.tone)}>
            {it.icon}
          </span>
          <div className="min-w-0">
            <p className="text-muted-foreground text-[11px] leading-tight sm:text-[13px]">{it.label}</p>
            {loading || it.value === undefined ? (
              <Skeleton className="mt-1 h-7 w-16" />
            ) : (
              <>
                <p className="text-[22px] leading-tight font-bold sm:text-[28px]">{num(it.value)}</p>
                <p className={cn("text-[10.5px] font-semibold sm:text-[12px]", it.week ? "text-[#3f8a5a]" : "text-muted-foreground")}>
                  {it.unit ? t("weekUnit", { n: num(it.week ?? 0), unit: it.unit }) : t("week", { n: num(it.week ?? 0) })}
                </p>
              </>
            )}
          </div>
        </article>
      ))}
    </div>
  );
}

function StatusPill({ doc }: { doc: ImportDocument }) {
  const { t } = useImpT();
  const job = doc.latest_job;
  let done = false;
  let label = t("st_none");
  let cls = "bg-[#f3ebe8] text-[#7a6d70] dark:bg-white/10 dark:text-[#cbbdb9]";
  if (job) {
    if (ACTIVE_STATUSES.includes(job.status)) {
      label = `${JOB_STATUS_LABEL[job.status]} ${job.progress_pct}%`;
      cls = "bg-[#fdf1dc] text-[#9a6a1d]";
    } else if (job.status === "awaiting_review") {
      done = job.pending === 0;
      label = job.pending > 0 ? t("st_review") : t("st_done");
      cls = job.pending > 0 ? "bg-[#fdf1dc] text-[#9a6a1d]" : "bg-[#e7f3e8] text-[#357049]";
    } else if (job.status === "completed") {
      done = true;
      label = t("st_done");
      cls = "bg-[#e7f3e8] text-[#357049]";
    } else if (job.status === "failed") {
      label = t("st_failed");
      cls = "bg-[#fbe3e3] text-[#b3262f]";
    } else {
      label = JOB_STATUS_LABEL[job.status];
    }
  }
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap", cls)}>
      {done && <Check className="size-3.5" />}
      {label}
    </span>
  );
}

type RowProps = {
  folders: { id: string; path: string }[];
  grammarByDoc: Map<string, GrammarJob>;
  onMove: (d: ImportDocument, folderId: string) => void;
  onProcess: (d: ImportDocument) => void;
  onDelete: (d: ImportDocument) => void;
  onOpenJob: (id: string) => void;
};

function HistoryTable({ docs, loading, full = false, ...p }: RowProps & { docs: ImportDocument[] | null; loading: boolean; full?: boolean }) {
  const { t } = useImpT();
  if (loading) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    );
  }
  if (!docs || docs.length === 0) {
    return (
      <div className="yuki-soft rounded-[14px] px-4 py-8 text-center">
        <FileText className="mx-auto mb-2 size-7 text-[#bd252d]" />
        <p className="font-semibold">{t("emptyDocs")}</p>
        <p className="text-muted-foreground text-[12.5px]">{t("emptyDocsHint")}</p>
      </div>
    );
  }
  return (
    <>
    <ul className="space-y-2 md:hidden" aria-label={t("listLabel")}>
      {docs.map((d) => (
        <HistoryCard key={d.id} doc={d} full={full} {...p} />
      ))}
    </ul>
    <div className="-mx-1 hidden overflow-x-auto px-1 md:block">
      <table className={cn("w-full border-collapse text-left text-[12.5px]", full ? "min-w-[1020px]" : "min-w-[860px]")}>
        <thead>
          <tr className="text-muted-foreground bg-[#f6e8e1]/60 text-[11.5px] dark:bg-white/5">
            <th className="rounded-l-[9px] px-3 py-2.5 font-semibold">{t("th_name")}</th>
            <th className="px-3 py-2.5 font-semibold">{t("th_type")}</th>
            <th className="px-3 py-2.5 font-semibold">{t("th_result")}</th>
            {full && <th className="px-3 py-2.5 font-semibold">{t("th_folder")}</th>}
            <th className="px-3 py-2.5 font-semibold">{t("th_date")}</th>
            <th className="px-3 py-2.5 font-semibold">{t("th_status")}</th>
            <th className="rounded-r-[9px] px-3 py-2.5 font-semibold">{t("th_action")}</th>
          </tr>
        </thead>
        <tbody>
          {docs.map((d) => (
            <HistoryRow key={d.id} doc={d} full={full} {...p} />
          ))}
        </tbody>
      </table>
    </div>
    </>
  );
}

function HistoryCard({ doc, full, folders, onMove, onProcess, onDelete, onOpenJob }: RowProps & { doc: ImportDocument; full: boolean }) {
  const { t, date } = useImpT();
  const job = doc.latest_job;
  const usable = job && job.status !== "cancelled" && job.status !== "failed";
  const active = job && ACTIVE_STATUSES.includes(job.status);
  return (
    <li className="yuki-soft rounded-[14px] p-3 text-[12.5px]" data-testid="doc-card">
      <div className="flex items-start gap-2.5">
        <span className="yuki-tint grid h-9 w-8 shrink-0 place-items-center rounded-[8px]">
          <FileText className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{doc.original_filename}</p>
          <p className="text-muted-foreground text-[11px]">
            {extOf(doc.original_filename).toUpperCase()} · {formatBytes(doc.size_bytes)} · {date(doc.created_at)}
          </p>
        </div>
        <StatusPill doc={doc} />
      </div>
      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
        <span>{t("nQ", { n: job ? job.candidates : 0 })}</span>
        <span>
          <span className="font-serif-jp text-[#bd252d]">あ</span> {t("nV", { n: doc.vocabulary_added })}
        </span>
        <span>
          <span className="font-serif-jp text-[#bd252d]">漢</span> {t("nK", { n: doc.kanji_added })}
        </span>
        {doc.questions_saved > 0 && <span className="text-muted-foreground">{t("nSaved", { n: doc.questions_saved })}</span>}
      </p>
      {active && <Progress value={job.progress_pct} className="mt-2 h-1" />}
      {full && (
        <NativeSelect
          aria-label={t("folderOfMobile", { name: doc.original_filename })}
          className="mt-2 w-full"
          value={doc.folder_id ?? ""}
          onChange={(e) => onMove(doc, e.target.value)}
        >
          <option value="">{t("noFolder")}</option>
          {folders.map((f) => (
            <option key={f.id} value={f.id}>
              {f.path}
            </option>
          ))}
        </NativeSelect>
      )}
      <div className="mt-2 flex items-center gap-0.5">
        <IconAction label={t("preview", { name: doc.original_filename })} href={`/api/v1/imports/documents/${doc.id}/file`}>
          <Eye />
        </IconAction>
        <IconAction label={t("download", { name: doc.original_filename })} href={`/api/v1/imports/documents/${doc.id}/file?download=true`} download>
          <Download />
        </IconAction>
        <IconAction label={t("del", { name: doc.original_filename })} onClick={() => onDelete(doc)}>
          <Trash2 />
        </IconAction>
        <span className="flex-1" />
        {usable ? (
          <Button size="sm" variant="outline" className="h-8 rounded-full px-3" onClick={() => onOpenJob(job.id)}>
            {active ? t("continue") : job.pending > 0 ? t("reviewQ") : t("seeResult")}
          </Button>
        ) : (
          <Button size="sm" className="h-8 rounded-full px-3" onClick={() => onProcess(doc)}>
            <Play /> {job ? t("reprocess") : t("process")}
          </Button>
        )}
      </div>
    </li>
  );
}

function HistoryRow({ doc, full, folders, onMove, onProcess, onDelete, onOpenJob }: RowProps & { doc: ImportDocument; full: boolean }) {
  const { t, date } = useImpT();
  const job = doc.latest_job;
  const usable = job && job.status !== "cancelled" && job.status !== "failed";
  const active = job && ACTIVE_STATUSES.includes(job.status);
  const ext = extOf(doc.original_filename).toUpperCase();
  return (
    <tr className="border-border/70 border-b last:border-b-0" data-testid="doc-row" data-doc={doc.original_filename}>
      <td className="px-3 py-2.5">
        <div className="flex items-center gap-2.5">
          <span className="yuki-tint grid h-9 w-8 shrink-0 place-items-center rounded-[8px]">
            <FileText className="size-4" />
          </span>
          <span className="min-w-0">
            <span className="block max-w-[260px] truncate font-semibold">{doc.original_filename}</span>
            <span className="text-muted-foreground text-[11px]">
              {formatBytes(doc.size_bytes)}
              {doc.page_count ? ` · ${t("pages", { n: doc.page_count })}` : ""}
              {doc.questions_saved > 0 && ` · ${t("nSaved", { n: doc.questions_saved })}`}
            </span>
          </span>
        </div>
      </td>
      <td className="px-3 py-2.5">{ext}</td>
      <td className="px-3 py-2.5">
        <span className="flex items-center gap-3 whitespace-nowrap">
          <span className="inline-flex items-center gap-1" title={t("t_q")}>
            <FileText className="text-muted-foreground size-3.5" /> {t("nQ", { n: job ? job.candidates : 0 })}
          </span>
          <span className="inline-flex items-center gap-1" title={t("t_v")}>
            <span className="font-serif-jp text-[#bd252d]">あ</span> {t("nV", { n: doc.vocabulary_added })}
          </span>
          <span className="inline-flex items-center gap-1" title={t("t_k")}>
            <span className="font-serif-jp text-[#bd252d]">漢</span> {t("nK", { n: doc.kanji_added })}
          </span>
        </span>
      </td>
      {full && (
        <td className="px-3 py-2.5">
          <NativeSelect
            aria-label={t("folderOf", { name: doc.original_filename })}
            className="w-44"
            value={doc.folder_id ?? ""}
            onChange={(e) => onMove(doc, e.target.value)}
          >
            <option value="">{t("noFolder")}</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.path}
              </option>
            ))}
          </NativeSelect>
        </td>
      )}
      <td className="px-3 py-2.5 whitespace-nowrap">{date(doc.created_at)}</td>
      <td className="px-3 py-2.5">
        <StatusPill doc={doc} />
        {active && <Progress value={job.progress_pct} className="mt-1 h-1 w-24" />}
        {job?.error_message && <span className="text-destructive block max-w-[180px] truncate text-[10.5px]">{job.error_message}</span>}
      </td>
      <td className="px-3 py-2.5">
        <div className="flex items-center gap-0.5">
          <IconAction label={t("preview", { name: doc.original_filename })} href={`/api/v1/imports/documents/${doc.id}/file`}>
            <Eye />
          </IconAction>
          <IconAction label={t("download", { name: doc.original_filename })} href={`/api/v1/imports/documents/${doc.id}/file?download=true`} download>
            <Download />
          </IconAction>
          <IconAction label={t("del", { name: doc.original_filename })} onClick={() => onDelete(doc)}>
            <Trash2 />
          </IconAction>
          {usable ? (
            <Button size="sm" variant="outline" className="ml-1 h-7 rounded-full px-3 text-[11.5px]" onClick={() => onOpenJob(job.id)}>
              {active ? t("continue") : job.pending > 0 ? t("reviewQ") : t("seeResult")}
            </Button>
          ) : (
            <Button size="sm" className="ml-1 h-7 rounded-full px-3 text-[11.5px]" onClick={() => onProcess(doc)}>
              <Play /> {job ? t("reprocess") : t("process")}
            </Button>
          )}
        </div>
      </td>
    </tr>
  );
}

function IconAction({
  label,
  href,
  download,
  onClick,
  children,
}: {
  label: string;
  href?: string;
  download?: boolean;
  onClick?: () => void;
  children: React.ReactNode;
}) {
  const cls =
    "text-muted-foreground grid size-8 place-items-center rounded-[8px] transition-colors hover:bg-[#f7e7e2] hover:text-[#bd252d] dark:hover:bg-white/10 [&_svg]:size-[17px]";
  return href ? (
    <a href={href} target={download ? undefined : "_blank"} rel="noopener noreferrer" aria-label={label} title={label} className={cls}>
      {children}
    </a>
  ) : (
    <button type="button" onClick={onClick} aria-label={label} title={label} className={cls}>
      {children}
    </button>
  );
}

function ResultsPanel({
  docs,
  grammarByDoc,
  loading,
  onOpenJob,
}: {
  docs: ImportDocument[] | null;
  grammarByDoc: Map<string, GrammarJob>;
  loading: boolean;
  onOpenJob: (id: string) => void;
}) {
  const { t, date } = useImpT();
  const withResults = (docs ?? []).filter((d) => d.latest_job || grammarByDoc.has(d.id) || d.vocabulary_added || d.kanji_added);
  return (
    <section className="yuki-glass p-4 sm:p-5" aria-label={t("tab_results")}>
      <PanelTitle icon={Layers3}>{t("tab_results")}</PanelTitle>
      <p className="text-muted-foreground -mt-1 mb-4 text-[12.5px]">{t("resultsNote")}</p>
      {loading ? (
        <Skeleton className="h-24 w-full" />
      ) : withResults.length === 0 ? (
        <div className="yuki-soft rounded-[14px] px-4 py-8 text-center">
          <Layers3 className="mx-auto mb-2 size-7 text-[#bd252d]" />
          <p className="font-semibold">{t("emptyResults")}</p>
          <p className="text-muted-foreground text-[12.5px]">{t("emptyResultsHint")}</p>
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {withResults.map((d) => {
            const job = d.latest_job;
            const g = grammarByDoc.get(d.id);
            return (
              <article key={d.id} className="yuki-soft rounded-[16px] p-3.5" data-testid="result-card">
                <div className="mb-2 flex items-start gap-2.5">
                  <span className="yuki-tint grid h-9 w-8 shrink-0 place-items-center rounded-[8px]">
                    <FileText className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{d.original_filename}</p>
                    <p className="text-muted-foreground text-[11px]">
                      {d.folder_name ?? t("noFolder")} · {date(d.created_at)}
                    </p>
                  </div>
                  <StatusPill doc={d} />
                </div>
                <dl className="grid grid-cols-3 gap-2 text-center sm:grid-cols-6">
                  <Metric label={t("m_q")} value={job?.candidates ?? 0} />
                  <Metric label={t("m_saved")} value={job?.approved ?? 0} />
                  <Metric label={t("m_rej")} value={job?.rejected ?? 0} />
                  <Metric label={t("m_pending")} value={job?.pending ?? 0} />
                  <Metric label={t("m_v")} value={d.vocabulary_added} />
                  <Metric label={t("m_k")} value={d.kanji_added} />
                </dl>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px]">
                  {job && job.status !== "cancelled" && job.status !== "failed" && (
                    <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => onOpenJob(job.id)}>
                      {t("seeQResult")}
                    </Button>
                  )}
                  {g ? (
                    <Button size="sm" variant="outline" className="h-7 rounded-full" asChild>
                      <Link href={`/grammar/import/${g.id}`}>
                        {t("grammarJob", { n: g.extracted, p: g.pending })}
                      </Link>
                    </Button>
                  ) : (
                    <span className="text-muted-foreground">{t("grammarNone")}</span>
                  )}
                  {job?.engine && (
                    <span className="text-muted-foreground ml-auto inline-flex items-center gap-1">
                      {job.engine === "rule" ? t("noAi") : (
                        <>
                          <Sparkles className="size-3.5" /> AI
                        </>
                      )}
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  const { num } = useImpT();
  return (
    <div className="rounded-[10px] bg-white/70 px-1 py-1.5 dark:bg-white/5">
      <dd className="text-[16px] font-bold">{num(value)}</dd>
      <dt className="text-muted-foreground text-[10.5px]">{label}</dt>
    </div>
  );
}

function SettingsPanel({ prefs, setPrefs, config }: { prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void; config: ImportConfig | null }) {
  const { t } = useImpT();
  const ai = !!config?.ai_configured;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <section className="yuki-glass p-4 sm:p-5" aria-label={t("settingsLabel")}>
        <PanelTitle icon={Settings2}>{t("settingsTitle")}</PanelTitle>
        <p className="text-muted-foreground -mt-1 mb-3 text-[12.5px]">{t("settingsNote")}</p>
        <div className="mb-3 space-y-1">
          <label htmlFor="default-folder" className="text-[13px] font-semibold">
            {t("defFolder")}
          </label>
          <FolderSelect id="default-folder" value={prefs.folder} emptyLabel={t("defFolderNone")} allowCreate={false} onChange={(v) => setPrefs({ folder: v })} />
        </div>
        <div className="divide-border/60 divide-y">
          <FeatureRow
            title={t("useAi")}
            hint={ai ? t("useAiOn", { model: config?.ai_model ?? "AI" }) : t("useAiOff")}
            control={<Switch checked={prefs.useAi && ai} onChange={(v) => setPrefs({ useAi: v })} label={t("useAiShort")} disabled={!ai} />}
          />
          <FeatureRow
            title={t("vision")}
            hint={t("visionHint")}
            control={<Switch checked={prefs.vision && ai} onChange={(v) => setPrefs({ vision: v })} label={t("visionShort")} disabled={!ai} />}
          />
        </div>
        <div className="mt-2">
          <FeatureToggles prefs={prefs} setPrefs={setPrefs} config={config} />
        </div>
      </section>
      <section className="yuki-glass p-4 sm:p-5" aria-label={t("statusLabel")}>
        <PanelTitle icon={ShieldAlert}>{t("statusTitle")}</PanelTitle>
        <ul className="space-y-2 text-[13px]">
          <li className="yuki-soft rounded-[12px] px-3 py-2">
            <span className="font-semibold">{t("aiLine")}</span>
            {config ? (ai ? t("aiOn", { model: config.ai_model ?? config.ai_provider ?? "AI" }) : t("aiOff")) : t("loading")}
          </li>
          <li className="yuki-soft rounded-[12px] px-3 py-2">
            <span className="font-semibold">{t("limitLine")}</span>
            {t("limitVal", { mb: config?.max_upload_mb ?? 25, pages: config?.max_pages ?? 60 })}
          </li>
          <li className="yuki-soft rounded-[12px] px-3 py-2">
            <span className="font-semibold">{t("formatLine")}</span>
            {(config?.accepted_extensions ?? Object.keys(MIME_BY_EXT)).map((e) => e.toUpperCase()).join(", ")}
          </li>
          <li className="yuki-soft rounded-[12px] px-3 py-2">
            <span className="font-semibold">{t("storageLine")}</span>
            {config ? (config.upload_mode === "unavailable" ? t("st_unavail") : config.upload_mode === "blob" ? t("st_blob") : t("st_server")) : t("loading")}
          </li>
          {config?.ai_data_notice && <li className="text-muted-foreground px-1 text-[12px]">{config.ai_data_notice}</li>}
        </ul>
      </section>
    </div>
  );
}

function ProcessDialog({
  doc,
  config,
  prefs,
  onClose,
  onStarted,
}: {
  doc: ImportDocument | null;
  config: ImportConfig;
  prefs: Prefs;
  onClose: () => void;
  onStarted: (path: string) => void;
}) {
  const ai = config.ai_configured;
  const [rights, setRights] = useState(false);
  const [useAi, setUseAi] = useState(ai && prefs.useAi);
  const [consent, setConsent] = useState(false);
  const [vision, setVision] = useState(ai && prefs.vision);
  const [questions, setQuestions] = useState(prefs.questions || !(prefs.grammar && ai));
  const [grammar, setGrammar] = useState(ai && prefs.grammar);
  const [busy, setBusy] = useState(false);

  const needsConsent = ai && ((questions && useAi) || grammar);
  const canStart = rights && (questions || grammar) && (!needsConsent || consent) && !busy;

  async function start() {
    if (!doc) return;
    setBusy(true);
    try {
      let qJob: string | null = null;
      if (questions) {
        const job = await api(`/imports/documents/${doc.id}/jobs`, jobSchema, {
          method: "POST",
          body: { rights_confirmed: rights, use_ai: useAi, ai_consent: consent, vision: useAi && vision },
        });
        qJob = job.id;
      }
      let gJob: string | null = null;
      if (grammar) {
        try {
          const g = await api("/grammar/imports/jobs", grammarJobSchema, {
            method: "POST",
            body: { document_id: doc.id, ai_consent: consent, vision: false, force: false },
          });
          gJob = g.id;
        } catch (e) {
          toast.error(`Grammar belum bisa diproses: ${e instanceof Error ? e.message : "gagal"}`);
        }
      }
      if (qJob) {
        if (gJob) toast.success("Ekstraksi grammar dimulai. Buka dari tab Hasil Ekstraksi untuk menjalankan dan mereviewnya.");
        onStarted(`/import/jobs/${qJob}`);
      } else if (gJob) {
        onStarted(`/grammar/import/${gJob}`);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal memulai proses");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={!!doc} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Proses dokumen</DialogTitle>
          <DialogDescription className="break-all">{doc?.original_filename}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 text-sm">
          <fieldset className="space-y-2">
            <legend className="mb-1 font-medium">Yang diekstrak</legend>
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={questions} onChange={(e) => setQuestions(e.target.checked)} className="mt-1" />
              <span>Soal latihan/ujian (beserta kosakata dan kanji di penjelasan tiap soal)</span>
            </label>
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={grammar} disabled={!ai} onChange={(e) => setGrammar(e.target.checked)} className="mt-1" />
              <span>
                Pola grammar
                <span className="text-muted-foreground block">{ai ? "Hasilnya direview dulu sebelum masuk Grammar Library." : "Butuh AI aktif di server."}</span>
              </span>
            </label>
          </fieldset>

          {questions &&
            (ai ? (
              <fieldset className="space-y-2">
                <legend className="mb-1 font-medium">Metode deteksi soal</legend>
                <label className="flex items-start gap-2">
                  <input type="radio" name="engine" checked={useAi} onChange={() => setUseAi(true)} className="mt-1" />
                  <span>
                    <span className="font-medium">Dengan AI ({config.ai_model})</span>
                    <span className="text-muted-foreground block">
                      Bisa membaca scan/foto (OCR), memahami tata letak yang tidak rapi, dan menyusun bacaan panjang.
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-2">
                  <input type="radio" name="engine" checked={!useAi} onChange={() => setUseAi(false)} className="mt-1" />
                  <span>
                    <span className="font-medium">Tanpa AI (detektor pola teks)</span>
                    <span className="text-muted-foreground block">
                      Cepat dan tidak mengirim data keluar. Hanya untuk dokumen berteks dengan penomoran soal yang rapi.
                    </span>
                  </span>
                </label>
              </fieldset>
            ) : (
              <p className="text-muted-foreground">AI belum aktif, jadi soal dideteksi dari pola teks. Halaman berupa scan akan dilewati.</p>
            ))}

          {questions && useAi && ai && (
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={vision} onChange={(e) => setVision(e.target.checked)} className="mt-1" data-testid="vision-mode" />
              <span>
                Dokumen berisi gambar penting (choukai, ilustrasi, grafik).
                <span className="text-muted-foreground block">
                  Setiap halaman dibaca sebagai gambar. AI menandai lokasi gambar soal dan menjelaskan isinya, lalu gambarnya dipotong dan
                  disimpan ke folder saat soal disimpan. Lebih lambat dan memakai kuota AI lebih banyak (satu permintaan per halaman).
                </span>
              </span>
            </label>
          )}

          <label className="flex items-start gap-2">
            <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} className="mt-1" />
            <span>Saya berhak memakai materi ini untuk belajar pribadi (milik sendiri, dibeli, atau diizinkan pemiliknya).</span>
          </label>

          {needsConsent && (
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1" />
              <span>
                Saya setuju isi dokumen dikirim ke layanan AI. <span className="text-muted-foreground">{config.ai_data_notice}</span>
              </span>
            </label>
          )}

          <p className="text-muted-foreground text-xs">
            Kunci jawaban hanya ditandai &quot;dari dokumen&quot; bila memang tertulis di dokumen. Bila tidak ada, AI boleh memberi saran yang
            ditandai AI Suggested Answer (Requires Verification) dan tidak dianggap kunci resmi.
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button onClick={() => void start()} disabled={!canStart}>
            {busy ? <Loader2 className="animate-spin" /> : <Play />} Mulai
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
