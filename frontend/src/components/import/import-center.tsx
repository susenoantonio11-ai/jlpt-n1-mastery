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
const TABS: { id: Tab; label: string; icon: typeof CloudUpload }[] = [
  { id: "import", label: "Import Dokumen", icon: CloudUpload },
  { id: "history", label: "Riwayat Import", icon: Clock3 },
  { id: "results", label: "Hasil Ekstraksi", icon: Layers3 },
  { id: "settings", label: "Pengaturan", icon: Settings2 },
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

const nf = new Intl.NumberFormat("id-ID");
function fmtDate(iso: string) {
  return new Date(iso).toLocaleString("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function ImportCenter() {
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
    <div className="manabi-glass manabi-yuki">
      <SceneBackdrop theme="winter-momiji" />
      <div className="mx-auto w-full max-w-[1440px] pt-2 pb-10 md:pt-5">
        <header className="mb-5 flex items-start gap-3 sm:gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-[16px] bg-[linear-gradient(145deg,#d95b5c,#b8323c)] text-white shadow-[0_9px_20px_rgb(174_66_66/0.25)] sm:size-[66px] sm:rounded-[20px]">
            <FolderOpen className="size-6 sm:size-8" />
          </span>
          <div className="min-w-0 [text-shadow:0_0_10px_rgb(255_248_243/0.95),0_0_22px_rgb(255_248_243/0.8),0_0_2px_rgb(255_248_243)] dark:[text-shadow:0_1px_8px_rgb(0_0_0/0.6)]">
            <h1 className="font-serif text-[27px] leading-tight font-bold text-[#30262a] sm:text-[38px] dark:text-white">Document Import</h1>
            <p className="font-serif-jp relative mt-0.5 inline-flex items-center gap-2 text-[15px] tracking-wide text-[#3d3033] sm:text-[19px] dark:text-[#f0e2df]">
              ドキュメントのインポート
              <BrushStroke className="h-3 w-20 sm:w-28" />
            </p>
            <p className="mt-2 max-w-[860px] text-[12.5px] leading-relaxed font-medium text-[#3f3437] sm:text-[13.5px] dark:text-[#d8ccc9]">
              Unggah dan kelola dokumen belajar. Sistem akan mengekstrak soal, kosakata, kanji, dan materi penting secara otomatis.
            </p>
          </div>
        </header>

        <nav className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:gap-2.5" role="tablist" aria-label="Bagian Document Import">
          {TABS.map((t) => {
            const active = t.id === tab;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => goTab(t.id)}
                className={cn(
                  "inline-flex items-center justify-center gap-2 rounded-full border px-3 py-2.5 text-[12px] font-semibold transition-colors sm:min-w-[190px] sm:px-5 sm:text-[13px]",
                  active
                    ? "border-[#b93640] bg-[#c0393f] text-white shadow-[0_6px_15px_rgb(189_57_65/0.25)]"
                    : "border-white/85 bg-[rgb(255_250_246/0.82)] text-[#4a3e41] shadow-[0_3px_12px_rgb(99_65_58/0.06)] hover:bg-white dark:border-white/10 dark:bg-white/5 dark:text-[#eadcd9]",
                )}
              >
                <t.icon className="size-4" /> {t.label}
              </button>
            );
          })}
        </nav>

        {loadError && (
          <Alert variant="destructive" className="mb-4">
            <AlertTitle>Gagal memuat</AlertTitle>
            <AlertDescription>
              {loadError}
              <Button size="sm" variant="outline" className="mt-2 w-fit" onClick={() => void reload()}>
                <RotateCw /> Coba lagi
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {config?.upload_mode === "unavailable" && (
          <Alert variant="destructive" className="mb-4">
            <AlertTitle>Penyimpanan file belum terhubung</AlertTitle>
            <AlertDescription>
              Server API belum terhubung ke Vercel Blob, jadi upload belum bisa dipakai. Pemilik aplikasi perlu menghubungkan Blob
              store ke project API di dashboard Vercel.
            </AlertDescription>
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
              <section className="yuki-glass min-w-0 p-4 sm:p-5 md:col-span-2 xl:col-span-1" aria-label="Unggah dokumen">
                <div className="mb-3 flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                  <label htmlFor="import-folder" className="shrink-0 text-[13px] font-semibold">
                    Folder tujuan
                  </label>
                  <div className="min-w-0 flex-1">
                    <FolderSelect
                      id="import-folder"
                      value={folderId}
                      emptyLabel="Pilih folder..."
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
                  aria-label="Pilih atau jatuhkan file di sini"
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
                      : "border-[#be5b5b]/40 bg-[linear-gradient(135deg,rgb(255_251_247/0.75),rgb(250_235_233/0.5))] hover:border-[#bf5155]/70 dark:bg-white/[0.03]",
                  )}
                >
                  <CloudUpload className="mb-1 size-12 text-[#c0393f]" strokeWidth={1.6} />
                  <p className="text-[17px] font-bold">Unggah Dokumen Belajar</p>
                  <p className="text-muted-foreground text-[13px]">Seret &amp; lepas file di sini, atau klik untuk memilih file</p>
                  <span className="mt-3 inline-flex items-center gap-2 rounded-full bg-[#c0393f] px-7 py-2.5 text-[13px] font-bold text-white shadow-[0_6px_14px_rgb(185_54_64/0.25)]">
                    <Upload className="size-4" /> Pilih File
                  </span>
                  <p className="text-muted-foreground mt-3 text-[11px]">Format: PDF, DOCX, DOC, PPTX, XLSX, TXT, JPG, PNG</p>
                  <p className="text-muted-foreground text-[11px]">
                    Maksimal {config?.max_upload_mb ?? 25} MB per file · {config?.max_pages ?? 60} halaman per dokumen · Bisa beberapa file
                    sekaligus
                  </p>
                </div>

                {staged.length > 0 && (
                  <div className="mt-3" aria-label="File dipilih">
                    <div className="mb-1.5 flex items-center justify-between text-[12px]">
                      <strong>{staged.length} file dipilih</strong>
                      <button type="button" className="font-semibold text-[#b43c43]" onClick={() => setStaged([])}>
                        Hapus semua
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
                              <Check className="inline size-3.5" /> Siap
                            </span>
                          )}
                          <button
                            type="button"
                            aria-label={`Hapus ${s.file.name} dari daftar`}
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
                  <ul className="mt-3 space-y-1.5" aria-label="Antrean upload">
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
                              <span className="font-semibold text-[#43835e]">{q.note ?? "Terupload"}</span>
                              {doc && !doc.latest_job && (
                                <>
                                  <Button size="sm" className="h-7" onClick={() => setProcessDoc(doc)}>
                                    <Play /> Proses
                                  </Button>
                                  <Button size="sm" variant="ghost" className="h-7" onClick={() => setDeleteDoc(doc)}>
                                    Batalkan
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
                    {folderId
                      ? `Dokumen, gambar soal, dan soal yang disimpan masuk ke ${folderName ?? "folder ini"}.`
                      : "Pilih folder tujuan dulu agar hasil import tersimpan rapi."}
                  </span>
                  <Button
                    onClick={() => void startImport()}
                    disabled={!folderId || uploading || !staged.some((s) => !s.error) || config?.upload_mode === "unavailable"}
                    className="rounded-[11px]"
                  >
                    {uploading ? <Loader2 className="animate-spin" /> : <Upload />} Mulai Import
                  </Button>
                </div>
              </section>

              <section className="yuki-glass min-w-0 p-4" aria-label="Sumber import">
                <PanelTitle icon={FolderOpen}>Sumber Import</PanelTitle>
                <div className="space-y-2">
                  <SourceButton icon={Laptop} title="Dari Perangkat (Upload File)" hint="Pilih file dari komputer atau HP" onClick={() => openPicker(false)} />
                  <SourceButton
                    icon={Images}
                    title="Dari Media Library"
                    hint="Buka dokumen yang sudah tersimpan, lalu pilih Proses"
                    href={folderId ? `/media?folder=${folderId}` : "/media"}
                  />
                  <SourceButton
                    icon={ListChecks}
                    title="Dari Question Bank"
                    hint="Ambil kosakata & kanji dari soal tersimpan"
                    href={folderId ? `/questions?folder=${folderId}` : "/questions"}
                  />
                  <SourceButton
                    icon={ScanText}
                    title="Pindai Gambar (OCR)"
                    hint={config && !config.ai_configured ? "Butuh AI aktif di server" : "JPG/PNG dibaca dengan AI"}
                    onClick={() => openPicker(true)}
                  />
                </div>
              </section>

              <section className="yuki-glass min-w-0 p-4" aria-label="Fitur ekstraksi">
                <PanelTitle icon={Sparkles}>Fitur Ekstraksi</PanelTitle>
                <FeatureToggles prefs={prefs} setPrefs={setPrefs} config={config} />
              </section>
            </div>

            <StatsRow summary={summary} loading={!summary && !loadError} />

            <section className="yuki-glass p-4 sm:p-5" aria-label="Riwayat import">
              <div className="mb-3 flex items-center justify-between gap-3">
                <PanelTitle icon={Clock3} className="mb-0">
                  Riwayat Import Terbaru
                </PanelTitle>
                <button
                  type="button"
                  onClick={() => goTab("history")}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/90 px-4 whitespace-nowrap py-1.5 text-[12.5px] font-bold text-[#b93640] shadow-sm hover:bg-white dark:bg-white/10"
                >
                  Lihat Semua <ArrowRight className="size-4" />
                </button>
              </div>
              <HistoryTable docs={docs?.slice(0, 5) ?? null} loading={docs === null && !loadError} {...rowProps} />
            </section>
          </>
        )}

        {tab === "history" && (
          <section className="yuki-glass p-4 sm:p-5" aria-label="Riwayat import lengkap">
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <PanelTitle icon={Clock3} className="mb-0">
                Riwayat Import
              </PanelTitle>
              {docs && <span className="text-muted-foreground text-xs">{docs.length} dokumen</span>}
              <div className="flex flex-1 flex-wrap items-center justify-end gap-3">
                <div className="w-full sm:w-64">
                  <FolderSelect
                    value={folderId}
                    emptyLabel="Semua folder"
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
            <DialogTitle>Hapus dokumen?</DialogTitle>
            <DialogDescription>
              File &quot;{deleteDoc?.original_filename}&quot; dan kandidat soal yang belum disimpan akan dihapus. Soal yang sudah masuk
              Question Bank tidak ikut terhapus.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteDoc(null)}>
              Batal
            </Button>
            <Button variant="destructive" onClick={() => void confirmDelete()}>
              <Trash2 /> Hapus
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function BrushStroke({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 12" className={className} aria-hidden>
      <path d="M2 7.5 C 30 4.2, 70 3.2, 118 5.6 C 80 6.4, 40 8.4, 6 10.2 Z" fill="#c0393f" opacity="0.92" />
    </svg>
  );
}

function PanelTitle({ icon: Icon, children, className }: { icon: typeof Clock3; children: React.ReactNode; className?: string }) {
  return (
    <h2 className={cn("mb-3 flex items-center gap-2 text-[16px] font-bold text-[#b43d43] dark:text-[#f0a0a6]", className)}>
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
    "yuki-soft flex w-full items-center gap-2.5 rounded-[12px] px-2.5 py-2 text-left transition-colors hover:border-[#be4349]/40 hover:bg-[#fff5f0]/90 dark:hover:bg-white/10";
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
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[#b93640]" title="Selalu aktif">
      <Check className="size-4" />
    </span>
  );
}

function FeatureToggles({ prefs, setPrefs, config }: { prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void; config: ImportConfig | null }) {
  const ai = !!config?.ai_configured;
  return (
    <div className="divide-border/60 divide-y">
      <FeatureRow
        title="Ekstrak soal latihan/ujian"
        hint="Soal dideteksi lalu kamu review sebelum masuk Question Bank."
        control={<Switch checked={prefs.questions} onChange={(v) => setPrefs({ questions: v })} label="Ekstrak soal latihan/ujian" />}
      />
      <FeatureRow
        title="Ambil kosakata & arti"
        hint="Dari penjelasan AI tiap soal. Simpan kata pilihanmu ke Kosakata & Kanji."
        control={<AutoMark />}
      />
      <FeatureRow
        title="Deteksi kanji & bacaan"
        hint="Kanji di tiap soal ditampilkan saat review dan bisa disimpan."
        control={<AutoMark />}
      />
      <FeatureRow
        title="Identifikasi grammar"
        hint={ai ? "Pola grammar masuk antrean review Grammar Library." : "Butuh AI aktif di server."}
        control={
          <Switch checked={prefs.grammar && ai} onChange={(v) => setPrefs({ grammar: v })} label="Identifikasi grammar" disabled={!ai} />
        }
      />
      <FeatureRow
        title="Simpan ke library terkait"
        hint="Hasil yang kamu setujui otomatis masuk Question Bank / Grammar Library di folder yang sama."
        control={<AutoMark />}
      />
    </div>
  );
}

function StatsRow({ summary, loading }: { summary: ImportSummary | null; loading: boolean }) {
  const items = [
    { label: "Total Dokumen", value: summary?.total_documents, week: summary?.documents_week, unit: "minggu ini", icon: <FileText className="size-6" />, tone: "text-[#c0393f] bg-[#fbe6e6]" },
    { label: "Soal Diekstrak", value: summary?.questions_extracted, week: summary?.questions_week, unit: "soal", icon: <ListChecks className="size-6" />, tone: "text-[#c0393f] bg-[#fbe8e2]" },
    { label: "Kosakata Ditambahkan", value: summary?.vocabulary_added, week: summary?.vocabulary_week, unit: "kata", icon: <span className="font-serif-jp text-[24px] leading-none">あ</span>, tone: "text-[#c0393f] bg-[#f9ece4]" },
    { label: "Kanji Ditambahkan", value: summary?.kanji_added, week: summary?.kanji_week, unit: "kanji", icon: <span className="font-serif-jp text-[24px] leading-none">漢</span>, tone: "text-[#c0393f] bg-[#fbe6e6]" },
  ];
  return (
    <div className="my-4 grid grid-cols-2 gap-2.5 sm:gap-4 xl:grid-cols-4" aria-label="Statistik import" data-testid="import-stats">
      {items.map((it) => (
        <article key={it.label} className="yuki-glass flex min-h-[92px] items-center gap-3 p-3 sm:min-h-[104px] sm:gap-4 sm:p-4">
          <span className={cn("grid size-10 shrink-0 place-items-center rounded-[14px] bg-white shadow-sm sm:size-14 dark:bg-white/10", it.tone)}>
            {it.icon}
          </span>
          <div className="min-w-0">
            <p className="text-muted-foreground text-[11px] leading-tight sm:text-[13px]">{it.label}</p>
            {loading || it.value === undefined ? (
              <Skeleton className="mt-1 h-7 w-16" />
            ) : (
              <>
                <p className="text-[22px] leading-tight font-bold sm:text-[28px]">{nf.format(it.value)}</p>
                <p className={cn("text-[10.5px] font-semibold sm:text-[12px]", it.week ? "text-[#3f8a5a]" : "text-muted-foreground")}>
                  + {nf.format(it.week ?? 0)} {it.unit === "minggu ini" ? "minggu ini" : `${it.unit} minggu ini`}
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
  const job = doc.latest_job;
  let label = "Belum diproses";
  let cls = "bg-[#f3ebe8] text-[#7a6d70] dark:bg-white/10 dark:text-[#cbbdb9]";
  if (job) {
    if (ACTIVE_STATUSES.includes(job.status)) {
      label = `${JOB_STATUS_LABEL[job.status]} ${job.progress_pct}%`;
      cls = "bg-[#fdf1dc] text-[#9a6a1d]";
    } else if (job.status === "awaiting_review") {
      label = job.pending > 0 ? "Perlu review" : "Selesai";
      cls = job.pending > 0 ? "bg-[#fdf1dc] text-[#9a6a1d]" : "bg-[#e7f3e8] text-[#357049]";
    } else if (job.status === "completed") {
      label = "Selesai";
      cls = "bg-[#e7f3e8] text-[#357049]";
    } else if (job.status === "failed") {
      label = "Gagal";
      cls = "bg-[#fbe3e3] text-[#b3262f]";
    } else {
      label = JOB_STATUS_LABEL[job.status];
    }
  }
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap", cls)}>
      {label === "Selesai" && <Check className="size-3.5" />}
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
        <FileText className="mx-auto mb-2 size-7 text-[#c0393f]" />
        <p className="font-semibold">Belum ada dokumen</p>
        <p className="text-muted-foreground text-[12.5px]">Upload dokumen belajar pertamamu di tab Import Dokumen.</p>
      </div>
    );
  }
  return (
    <>
    <ul className="space-y-2 md:hidden" aria-label="Daftar dokumen">
      {docs.map((d) => (
        <HistoryCard key={d.id} doc={d} full={full} {...p} />
      ))}
    </ul>
    <div className="-mx-1 hidden overflow-x-auto px-1 md:block">
      <table className={cn("w-full border-collapse text-left text-[12.5px]", full ? "min-w-[1020px]" : "min-w-[860px]")}>
        <thead>
          <tr className="text-muted-foreground bg-[#f6e8e1]/60 text-[11.5px] dark:bg-white/5">
            <th className="rounded-l-[9px] px-3 py-2.5 font-semibold">Nama Dokumen</th>
            <th className="px-3 py-2.5 font-semibold">Tipe</th>
            <th className="px-3 py-2.5 font-semibold">Hasil Ekstraksi</th>
            {full && <th className="px-3 py-2.5 font-semibold">Folder</th>}
            <th className="px-3 py-2.5 font-semibold">Tanggal Import</th>
            <th className="px-3 py-2.5 font-semibold">Status</th>
            <th className="rounded-r-[9px] px-3 py-2.5 font-semibold">Aksi</th>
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
            {extOf(doc.original_filename).toUpperCase()} · {formatBytes(doc.size_bytes)} · {fmtDate(doc.created_at)}
          </p>
        </div>
        <StatusPill doc={doc} />
      </div>
      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
        <span>{job ? job.candidates : 0} soal</span>
        <span>
          <span className="font-serif-jp text-[#c0393f]">あ</span> {doc.vocabulary_added} kata
        </span>
        <span>
          <span className="font-serif-jp text-[#c0393f]">漢</span> {doc.kanji_added} kanji
        </span>
        {doc.questions_saved > 0 && <span className="text-muted-foreground">{doc.questions_saved} soal tersimpan</span>}
      </p>
      {active && <Progress value={job.progress_pct} className="mt-2 h-1" />}
      {full && (
        <NativeSelect
          aria-label={`Folder ${doc.original_filename} (HP)`}
          className="mt-2 w-full"
          value={doc.folder_id ?? ""}
          onChange={(e) => onMove(doc, e.target.value)}
        >
          <option value="">Tanpa folder</option>
          {folders.map((f) => (
            <option key={f.id} value={f.id}>
              {f.path}
            </option>
          ))}
        </NativeSelect>
      )}
      <div className="mt-2 flex items-center gap-0.5">
        <IconAction label={`Preview ${doc.original_filename}`} href={`/api/v1/imports/documents/${doc.id}/file`}>
          <Eye />
        </IconAction>
        <IconAction label={`Download ${doc.original_filename}`} href={`/api/v1/imports/documents/${doc.id}/file?download=true`} download>
          <Download />
        </IconAction>
        <IconAction label={`Hapus ${doc.original_filename}`} onClick={() => onDelete(doc)}>
          <Trash2 />
        </IconAction>
        <span className="flex-1" />
        {usable ? (
          <Button size="sm" variant="outline" className="h-8 rounded-full px-3" onClick={() => onOpenJob(job.id)}>
            {active ? "Lanjutkan" : job.pending > 0 ? "Review soal" : "Lihat hasil"}
          </Button>
        ) : (
          <Button size="sm" className="h-8 rounded-full px-3" onClick={() => onProcess(doc)}>
            <Play /> {job ? "Proses ulang" : "Proses"}
          </Button>
        )}
      </div>
    </li>
  );
}

function HistoryRow({ doc, full, folders, onMove, onProcess, onDelete, onOpenJob }: RowProps & { doc: ImportDocument; full: boolean }) {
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
              {doc.page_count ? ` · ${doc.page_count} hal` : ""}
              {doc.questions_saved > 0 && ` · ${doc.questions_saved} soal tersimpan`}
            </span>
          </span>
        </div>
      </td>
      <td className="px-3 py-2.5">{ext}</td>
      <td className="px-3 py-2.5">
        <span className="flex items-center gap-3 whitespace-nowrap">
          <span className="inline-flex items-center gap-1" title="Soal yang terdeteksi dari dokumen">
            <FileText className="text-muted-foreground size-3.5" /> {job ? job.candidates : 0} soal
          </span>
          <span className="inline-flex items-center gap-1" title="Kosakata yang kamu simpan dari dokumen ini">
            <span className="font-serif-jp text-[#c0393f]">あ</span> {doc.vocabulary_added} kata
          </span>
          <span className="inline-flex items-center gap-1" title="Kanji yang kamu simpan dari dokumen ini">
            <span className="font-serif-jp text-[#c0393f]">漢</span> {doc.kanji_added} kanji
          </span>
        </span>
      </td>
      {full && (
        <td className="px-3 py-2.5">
          <NativeSelect
            aria-label={`Folder ${doc.original_filename}`}
            className="w-44"
            value={doc.folder_id ?? ""}
            onChange={(e) => onMove(doc, e.target.value)}
          >
            <option value="">Tanpa folder</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.path}
              </option>
            ))}
          </NativeSelect>
        </td>
      )}
      <td className="px-3 py-2.5 whitespace-nowrap">{fmtDate(doc.created_at)}</td>
      <td className="px-3 py-2.5">
        <StatusPill doc={doc} />
        {active && <Progress value={job.progress_pct} className="mt-1 h-1 w-24" />}
        {job?.error_message && <span className="text-destructive block max-w-[180px] truncate text-[10.5px]">{job.error_message}</span>}
      </td>
      <td className="px-3 py-2.5">
        <div className="flex items-center gap-0.5">
          <IconAction label={`Preview ${doc.original_filename}`} href={`/api/v1/imports/documents/${doc.id}/file`}>
            <Eye />
          </IconAction>
          <IconAction label={`Download ${doc.original_filename}`} href={`/api/v1/imports/documents/${doc.id}/file?download=true`} download>
            <Download />
          </IconAction>
          <IconAction label={`Hapus ${doc.original_filename}`} onClick={() => onDelete(doc)}>
            <Trash2 />
          </IconAction>
          {usable ? (
            <Button size="sm" variant="outline" className="ml-1 h-7 rounded-full px-3 text-[11.5px]" onClick={() => onOpenJob(job.id)}>
              {active ? "Lanjutkan" : job.pending > 0 ? "Review soal" : "Lihat hasil"}
            </Button>
          ) : (
            <Button size="sm" className="ml-1 h-7 rounded-full px-3 text-[11.5px]" onClick={() => onProcess(doc)}>
              <Play /> {job ? "Proses ulang" : "Proses"}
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
    "text-muted-foreground grid size-8 place-items-center rounded-[8px] transition-colors hover:bg-[#f7e7e2] hover:text-[#b43c43] dark:hover:bg-white/10 [&_svg]:size-[17px]";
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
  const withResults = (docs ?? []).filter((d) => d.latest_job || grammarByDoc.has(d.id) || d.vocabulary_added || d.kanji_added);
  return (
    <section className="yuki-glass p-4 sm:p-5" aria-label="Hasil ekstraksi">
      <PanelTitle icon={Layers3}>Hasil Ekstraksi</PanelTitle>
      <p className="text-muted-foreground -mt-1 mb-4 text-[12.5px]">
        Angka di bawah berasal dari proses terakhir tiap dokumen. Kosakata dan kanji dihitung dari kartu yang kamu simpan dari soal dokumen itu.
      </p>
      {loading ? (
        <Skeleton className="h-24 w-full" />
      ) : withResults.length === 0 ? (
        <div className="yuki-soft rounded-[14px] px-4 py-8 text-center">
          <Layers3 className="mx-auto mb-2 size-7 text-[#c0393f]" />
          <p className="font-semibold">Belum ada hasil ekstraksi</p>
          <p className="text-muted-foreground text-[12.5px]">Proses dokumen dari tab Import Dokumen untuk melihat hasilnya di sini.</p>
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
                      {d.folder_name ?? "Tanpa folder"} · {fmtDate(d.created_at)}
                    </p>
                  </div>
                  <StatusPill doc={d} />
                </div>
                <dl className="grid grid-cols-3 gap-2 text-center sm:grid-cols-6">
                  <Metric label="Soal" value={job?.candidates ?? 0} />
                  <Metric label="Disimpan" value={job?.approved ?? 0} />
                  <Metric label="Ditolak" value={job?.rejected ?? 0} />
                  <Metric label="Belum" value={job?.pending ?? 0} />
                  <Metric label="Kata" value={d.vocabulary_added} />
                  <Metric label="Kanji" value={d.kanji_added} />
                </dl>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px]">
                  {job && job.status !== "cancelled" && job.status !== "failed" && (
                    <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => onOpenJob(job.id)}>
                      Lihat hasil soal
                    </Button>
                  )}
                  {g ? (
                    <Button size="sm" variant="outline" className="h-7 rounded-full" asChild>
                      <Link href={`/grammar/import/${g.id}`}>
                        Grammar: {g.extracted} pola · {g.pending} belum direview
                      </Link>
                    </Button>
                  ) : (
                    <span className="text-muted-foreground">Grammar belum diproses</span>
                  )}
                  {job?.engine && (
                    <span className="text-muted-foreground ml-auto inline-flex items-center gap-1">
                      {job.engine === "rule" ? "Tanpa AI" : (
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
  return (
    <div className="rounded-[10px] bg-white/70 px-1 py-1.5 dark:bg-white/5">
      <dd className="text-[16px] font-bold">{nf.format(value)}</dd>
      <dt className="text-muted-foreground text-[10.5px]">{label}</dt>
    </div>
  );
}

function SettingsPanel({ prefs, setPrefs, config }: { prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void; config: ImportConfig | null }) {
  const ai = !!config?.ai_configured;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <section className="yuki-glass p-4 sm:p-5" aria-label="Pengaturan ekstraksi">
        <PanelTitle icon={Settings2}>Pengaturan Ekstraksi</PanelTitle>
        <p className="text-muted-foreground -mt-1 mb-3 text-[12.5px]">Disimpan di browser ini dan dipakai sebagai pilihan awal saat memproses dokumen.</p>
        <div className="mb-3 space-y-1">
          <label htmlFor="default-folder" className="text-[13px] font-semibold">
            Folder tujuan bawaan
          </label>
          <FolderSelect id="default-folder" value={prefs.folder} emptyLabel="Tidak ada (pilih setiap kali)" allowCreate={false} onChange={(v) => setPrefs({ folder: v })} />
        </div>
        <div className="divide-border/60 divide-y">
          <FeatureRow
            title="Pakai AI untuk mendeteksi soal"
            hint={ai ? `Model ${config?.ai_model ?? "AI"}. Bisa membaca scan dan tata letak yang tidak rapi.` : "AI belum aktif di server, deteksi memakai pola teks."}
            control={<Switch checked={prefs.useAi && ai} onChange={(v) => setPrefs({ useAi: v })} label="Pakai AI" disabled={!ai} />}
          />
          <FeatureRow
            title="Mode gambar (choukai, ilustrasi, grafik)"
            hint="Setiap halaman dibaca sebagai gambar dan gambar soal dipotong otomatis. Lebih lambat."
            control={<Switch checked={prefs.vision && ai} onChange={(v) => setPrefs({ vision: v })} label="Mode gambar" disabled={!ai} />}
          />
        </div>
        <div className="mt-2">
          <FeatureToggles prefs={prefs} setPrefs={setPrefs} config={config} />
        </div>
      </section>
      <section className="yuki-glass p-4 sm:p-5" aria-label="Status sistem import">
        <PanelTitle icon={ShieldAlert}>Status &amp; Batasan</PanelTitle>
        <ul className="space-y-2 text-[13px]">
          <li className="yuki-soft rounded-[12px] px-3 py-2">
            <span className="font-semibold">AI: </span>
            {config ? (ai ? `aktif (${config.ai_model ?? config.ai_provider})` : "belum aktif. Dokumen berteks tetap bisa diproses tanpa AI, scan/foto dilewati.") : "memuat..."}
          </li>
          <li className="yuki-soft rounded-[12px] px-3 py-2">
            <span className="font-semibold">Batas file: </span>
            {config?.max_upload_mb ?? 25} MB per file, {config?.max_pages ?? 60} halaman per dokumen
          </li>
          <li className="yuki-soft rounded-[12px] px-3 py-2">
            <span className="font-semibold">Format: </span>
            {(config?.accepted_extensions ?? Object.keys(MIME_BY_EXT)).map((e) => e.toUpperCase()).join(", ")}
          </li>
          <li className="yuki-soft rounded-[12px] px-3 py-2">
            <span className="font-semibold">Penyimpanan: </span>
            {config ? (config.upload_mode === "unavailable" ? "belum terhubung" : config.upload_mode === "blob" ? "Vercel Blob (privat)" : "server") : "memuat..."}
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
