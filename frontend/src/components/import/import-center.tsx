"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { upload as blobUpload } from "@vercel/blob/client";
import { Eye, FileText, FileUp, Folder, Loader2, Play, RotateCw, ShieldAlert, Sparkles, Trash2, UploadCloud } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FolderSelect } from "@/components/media/folder-select";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api";
import {
  ACTIVE_STATUSES,
  documentSchema,
  formatBytes,
  importConfigSchema,
  JOB_STATUS_LABEL,
  jobSchema,
  type ImportConfig,
  type ImportDocument,
} from "@/lib/import-schemas";
import { extOf, MIME_BY_EXT, safeBlobName } from "@/lib/upload-types";
import { z } from "zod";

type UploadItem = { key: string; name: string; size: number; status: "waiting" | "uploading" | "done" | "error"; pct: number; error?: string };

const meSchema = z.object({ id: z.string() });

async function uploadDirect(file: File, folderId: string): Promise<ImportDocument> {
  const send = () => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("filename", file.name);
    if (folderId) fd.append("folder_id", folderId);
    return fetch("/api/v1/imports/documents", { method: "POST", body: fd, credentials: "same-origin" });
  };
  let res = await send();
  if (res.status === 401) {
    await api("/users/me", meSchema); // memicu refresh token bila access token kedaluwarsa
    res = await send();
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, body?.error?.code ?? "error", body?.error?.message ?? "Upload gagal");
  return documentSchema.parse(body);
}

async function uploadViaBlob(file: File, userId: string, folderId: string, onPct: (n: number) => void): Promise<ImportDocument> {
  const ext = extOf(file.name);
  const blob = await blobUpload(`uploads/${userId}/${safeBlobName(file.name)}`, file, {
    access: "private",
    handleUploadUrl: "/api/uploads/blob",
    contentType: MIME_BY_EXT[ext],
    multipart: file.size > 8 * 1024 * 1024,
    onUploadProgress: (p) => onPct(Math.round(p.percentage)),
  });
  return api("/imports/documents/blob", documentSchema, {
    method: "POST",
    body: { pathname: blob.pathname, filename: file.name, folder_id: folderId || null },
  });
}

export function ImportCenter() {
  const router = useRouter();
  const params = useSearchParams();
  const [folderId, setFolderId] = useState(params.get("folder") ?? "");
  const [folderName, setFolderName] = useState<string | null>(null);
  const [onlyFolder, setOnlyFolder] = useState(!!params.get("folder"));
  const [allFolders, setAllFolders] = useState<{ id: string; path: string }[]>([]);
  const wantedDoc = params.get("doc");
  const [config, setConfig] = useState<ImportConfig | null>(null);
  const [docs, setDocs] = useState<ImportDocument[] | null>(null);
  const [queue, setQueue] = useState<UploadItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [processDoc, setProcessDoc] = useState<ImportDocument | null>(null);
  const [deleteDoc, setDeleteDoc] = useState<ImportDocument | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const reload = useCallback(async () => {
    try {
      const [c, d, f] = await Promise.all([
        api("/imports/config", importConfigSchema),
        api("/imports/documents", z.array(documentSchema)),
        api("/media/folders", z.array(z.object({ id: z.string(), path: z.string() }))).catch(() => []),
      ]);
      setConfig(c);
      setDocs(d);
      setAllFolders(f);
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

  function patchItem(key: string, patch: Partial<UploadItem>) {
    setQueue((q) => q.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  }

  async function handleFiles(list: FileList | File[]) {
    if (!config) return;
    if (!folderId) {
      toast.error("Pilih atau buat folder dulu agar soal hasil import tersimpan rapi.");
      return;
    }
    if (config.upload_mode === "unavailable") {
      toast.error("Upload belum tersedia: penyimpanan file belum terhubung.");
      return;
    }
    const files = Array.from(list);
    if (!files.length) return;
    const items: { file: File; item: UploadItem }[] = files.map((f, i) => {
      const ext = extOf(f.name);
      let error: string | undefined;
      if (!config.accepted_extensions.includes(ext)) error = "Format tidak didukung";
      else if (f.size > config.max_upload_mb * 1024 * 1024) error = `Lebih dari ${config.max_upload_mb} MB`;
      else if (f.size === 0) error = "File kosong";
      return {
        file: f,
        item: { key: `${Date.now()}-${i}-${f.name}`, name: f.name, size: f.size, status: error ? "error" : "waiting", pct: 0, error },
      };
    });
    setQueue((q) => [...items.map((x) => x.item), ...q].slice(0, 30));
    let userId: string | null = null;
    if (config.upload_mode === "blob") {
      try {
        userId = (await api("/users/me", meSchema)).id;
      } catch {
        toast.error("Sesi login berakhir. Silakan login ulang.");
        return;
      }
    }
    for (const { file, item } of items) {
      if (item.status === "error") continue;
      patchItem(item.key, { status: "uploading" });
      try {
        const doc =
          config.upload_mode === "blob" && userId
            ? await uploadViaBlob(file, userId, folderId, (pct) => patchItem(item.key, { pct }))
            : await uploadDirect(file, folderId);
        patchItem(item.key, { status: "done", pct: 100, error: doc.duplicate ? "File yang sama sudah pernah diupload" : undefined });
      } catch (e) {
        patchItem(item.key, { status: "error", error: e instanceof Error ? e.message : "Upload gagal" });
      }
    }
    await reload();
  }

  async function confirmDelete() {
    if (!deleteDoc) return;
    try {
      await api(`/imports/documents/${deleteDoc.id}`, null, { method: "DELETE" });
      toast.success("Dokumen dihapus. Soal yang sudah disimpan tetap ada di Question Bank.");
      setDeleteDoc(null);
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menghapus");
    }
  }

  return (
    <>
      <PageHeader
        title="Document Import"
        description="Pilih folder dulu, upload dokumen soal, biarkan sistem mendeteksi soalnya, lalu periksa sebelum disimpan ke Question Bank di folder yang sama."
        actions={
          <>
            {folderId && (
              <Button variant="outline" asChild>
                <Link href={`/media?folder=${folderId}`}>
                  <Folder /> Buka folder
                </Link>
              </Button>
            )}
            <Button variant="outline" asChild>
              <Link href={folderId ? `/questions?folder_id=${folderId}` : "/questions"}>Question Bank</Link>
            </Button>
          </>
        }
      />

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
            Server API belum terhubung ke Vercel Blob, jadi upload belum bisa dipakai. Pemilik aplikasi perlu menghubungkan
            Blob store ke project API di dashboard Vercel.
          </AlertDescription>
        </Alert>
      )}

      {config && !config.ai_configured && (
        <Alert className="mb-4">
          <ShieldAlert />
          <AlertTitle>AI belum aktif</AlertTitle>
          <AlertDescription>
            Dokumen teks (PDF berteks, DOCX, PPTX, TXT) tetap bisa diproses dengan detektor pola tanpa AI. Scan dan foto
            (JPG, PNG, PDF hasil scan) butuh OCR berbasis AI yang aktif setelah API key diisi di server.
          </AlertDescription>
        </Alert>
      )}

      <Card className="mb-6">
        <CardContent className="space-y-4">
          <div className="space-y-1">
            <Label htmlFor="import-folder" className="font-medium">
              1. Folder tujuan
            </Label>
            <FolderSelect
              id="import-folder"
              value={folderId}
              emptyLabel="Pilih folder..."
              onChange={(v, o) => {
                setFolderId(v);
                setFolderName(o?.path ?? null);
              }}
            />
            <p className="text-muted-foreground text-xs">
              Dokumen, gambar soal yang dipotong otomatis, dan soal yang kamu simpan akan masuk ke folder ini. Folder yang
              sama dipakai Media Library untuk audio choukai, jadi satu tes bisa disimpan di satu tempat.
            </p>
          </div>
          <p className="font-medium">2. Upload file soal{folderName ? ` ke ${folderName}` : ""}</p>
          <div
            aria-disabled={!folderId}
            role="button"
            tabIndex={0}
            aria-label="Pilih atau jatuhkan file di sini"
            onClick={() => inputRef.current?.click()}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && inputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void handleFiles(e.dataTransfer.files);
            }}
            className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors ${
              dragging ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"
            } ${folderId ? "" : "opacity-60"}`}
          >
            <UploadCloud className="text-muted-foreground size-10" />
            <p className="font-medium">
              {folderId ? "Jatuhkan file di sini atau klik untuk memilih" : "Pilih folder dulu, lalu jatuhkan file di sini"}
            </p>
            <p className="text-muted-foreground text-sm">
              PDF, DOCX, DOC, PPTX, XLSX, TXT, JPG, PNG. Maksimal {config?.max_upload_mb ?? 25} MB per file dan {config?.max_pages ?? 60}{" "}
              halaman. Bisa beberapa file sekaligus.
            </p>
            <input
              ref={inputRef}
              type="file"
              multiple
              hidden
              accept={(config?.accepted_extensions ?? Object.keys(MIME_BY_EXT)).map((e) => `.${e}`).join(",")}
              onChange={(e) => {
                if (e.target.files) void handleFiles(e.target.files);
                e.target.value = "";
              }}
            />
          </div>
          {queue.length > 0 && (
            <ul className="mt-4 space-y-2" aria-label="Antrean upload">
              {queue.map((q) => (
                <li key={q.key} className="flex items-center gap-3 text-sm">
                  <FileText className="text-muted-foreground size-4 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{q.name}</span>
                  <span className="text-muted-foreground shrink-0">{formatBytes(q.size)}</span>
                  {q.status === "uploading" && (
                    <span className="flex w-28 items-center gap-2">
                      <Progress value={q.pct} />
                      <Loader2 className="size-4 animate-spin" />
                    </span>
                  )}
                  {q.status === "waiting" && <Badge variant="outline">Menunggu</Badge>}
                  {q.status === "done" && <Badge variant="secondary">{q.error ?? "Terupload"}</Badge>}
                  {q.status === "error" && <Badge variant="destructive">{q.error}</Badge>}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold">Riwayat import</h2>
        {folderId && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={onlyFolder} onChange={(e) => setOnlyFolder(e.target.checked)} />
            Hanya folder ini
          </label>
        )}
      </div>
      {docs === null && !loadError ? (
        <div className="space-y-2">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : shownDocs && shownDocs.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileUp />
            </EmptyMedia>
            <EmptyTitle>Belum ada dokumen</EmptyTitle>
            <EmptyDescription>Upload dokumen soal pertama kamu di atas.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="space-y-3">
          {shownDocs?.map((d) => (
            <DocumentRow
              key={d.id}
              doc={d}
              folders={allFolders}
              onMove={(t) => void moveDoc(d, t)}
              onProcess={() => setProcessDoc(d)}
              onDelete={() => setDeleteDoc(d)}
              onOpenJob={(id) => router.push(`/import/jobs/${id}`)}
            />
          ))}
        </div>
      )}

      {config && (
        <ProcessDialog
          key={processDoc?.id ?? "none"}
          doc={processDoc}
          config={config}
          onClose={() => setProcessDoc(null)}
          onStarted={(jobId) => router.push(`/import/jobs/${jobId}`)}
        />
      )}

      <Dialog open={!!deleteDoc} onOpenChange={(o) => !o && setDeleteDoc(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Hapus dokumen?</DialogTitle>
            <DialogDescription>
              File &quot;{deleteDoc?.original_filename}&quot; dan kandidat soal yang belum disimpan akan dihapus. Soal yang sudah
              masuk Question Bank tidak ikut terhapus.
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
    </>
  );
}

function DocumentRow({
  doc,
  folders,
  onMove,
  onProcess,
  onDelete,
  onOpenJob,
}: {
  doc: ImportDocument;
  folders: { id: string; path: string }[];
  onMove: (folderId: string) => void;
  onProcess: () => void;
  onDelete: () => void;
  onOpenJob: (id: string) => void;
}) {
  const job = doc.latest_job;
  const active = job && ACTIVE_STATUSES.includes(job.status);
  return (
    <Card>
      <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <FileText className="text-muted-foreground size-4 shrink-0" />
            <span className="truncate font-medium">{doc.original_filename}</span>
          </div>
          <p className="text-muted-foreground mt-1 text-xs">
            {formatBytes(doc.size_bytes)}
            {doc.page_count ? ` · ${doc.page_count} halaman` : ""} · diupload{" "}
            {new Date(doc.created_at).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })}
            {doc.questions_saved > 0 && ` · ${doc.questions_saved} soal tersimpan`}
          </p>
          <div className="mt-2 flex items-center gap-2 text-xs">
            <Folder className="size-3.5 text-amber-500" />
            <NativeSelect
              aria-label={`Folder ${doc.original_filename}`}
              className="w-56"
              value={doc.folder_id ?? ""}
              onChange={(e) => onMove(e.target.value)}
            >
              <option value="">Tanpa folder</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.path}
                </option>
              ))}
            </NativeSelect>
          </div>
          {job && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <Badge variant={job.status === "failed" ? "destructive" : job.status === "awaiting_review" ? "default" : "secondary"}>
                {JOB_STATUS_LABEL[job.status]}
              </Badge>
              {job.engine === "rule" ? (
                <Badge variant="outline">Tanpa AI</Badge>
              ) : (
                <Badge variant="outline">
                  <Sparkles /> AI
                </Badge>
              )}
              {active && <Progress value={job.progress_pct} className="w-32" />}
              {job.candidates > 0 && (
                <span className="text-muted-foreground">
                  {job.candidates} kandidat · {job.approved} disimpan · {job.rejected} ditolak · {job.pending} belum direview
                </span>
              )}
              {job.error_message && <span className="text-destructive">{job.error_message}</span>}
            </div>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button variant="ghost" size="sm" asChild>
            <a href={`/api/v1/imports/documents/${doc.id}/file`} target="_blank" rel="noopener noreferrer">
              <Eye /> Lihat
            </a>
          </Button>
          {job && job.status !== "cancelled" && job.status !== "failed" ? (
            <Button size="sm" onClick={() => onOpenJob(job.id)}>
              {active ? "Lanjutkan proses" : job.pending > 0 ? "Review soal" : "Lihat hasil"}
            </Button>
          ) : (
            <Button size="sm" onClick={onProcess}>
              <Play /> {job ? "Proses ulang" : "Proses"}
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={onDelete} aria-label={`Hapus ${doc.original_filename}`}>
            <Trash2 />
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function ProcessDialog({
  doc,
  config,
  onClose,
  onStarted,
}: {
  doc: ImportDocument | null;
  config: ImportConfig;
  onClose: () => void;
  onStarted: (jobId: string) => void;
}) {
  const [rights, setRights] = useState(false);
  const [useAi, setUseAi] = useState(config.ai_configured);
  const [consent, setConsent] = useState(false);
  const [vision, setVision] = useState(false);
  const [busy, setBusy] = useState(false);

  const needsConsent = useAi && config.ai_configured;
  const canStart = rights && (!needsConsent || consent) && !busy;

  async function start() {
    if (!doc) return;
    setBusy(true);
    try {
      const job = await api(`/imports/documents/${doc.id}/jobs`, jobSchema, {
        method: "POST",
        body: { rights_confirmed: rights, use_ai: useAi, ai_consent: consent, vision: useAi && vision },
      });
      onStarted(job.id);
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
          {config.ai_configured ? (
            <fieldset className="space-y-2">
              <legend className="mb-1 font-medium">Metode deteksi</legend>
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
            <p className="text-muted-foreground">
              AI belum aktif, jadi soal dideteksi dari pola teks. Halaman berupa scan akan dilewati.
            </p>
          )}

          {useAi && config.ai_configured && (
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={vision}
                onChange={(e) => setVision(e.target.checked)}
                className="mt-1"
                data-testid="vision-mode"
              />
              <span>
                Dokumen berisi gambar penting (choukai, ilustrasi, grafik).
                <span className="text-muted-foreground block">
                  Setiap halaman dibaca sebagai gambar. AI menandai lokasi gambar soal dan menjelaskan isinya, lalu gambarnya
                  dipotong dan disimpan ke folder saat soal disimpan. Lebih lambat dan memakai kuota AI lebih banyak (satu
                  permintaan per halaman).
                </span>
              </span>
            </label>
          )}

          <label className="flex items-start gap-2">
            <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} className="mt-1" />
            <span>
              Saya berhak memakai materi ini untuk belajar pribadi (milik sendiri, dibeli, atau diizinkan pemiliknya).
            </span>
          </label>

          {needsConsent && (
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1" />
              <span>
                Saya setuju isi dokumen dikirim ke layanan AI.{" "}
                <span className="text-muted-foreground">{config.ai_data_notice}</span>
              </span>
            </label>
          )}

          <p className="text-muted-foreground text-xs">
            Kunci jawaban hanya ditandai &quot;dari dokumen&quot; bila memang tertulis di dokumen. Bila tidak ada, AI boleh memberi
            saran yang ditandai AI Suggested Answer (Requires Verification) dan tidak dianggap kunci resmi.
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
