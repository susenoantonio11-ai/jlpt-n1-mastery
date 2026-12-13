"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ChevronRight,
  FileText,
  FileUp,
  Folder,
  FolderPlus,
  Headphones,
  ImageIcon,
  Library,
  Loader2,
  Music,
  Pencil,
  Trash2,
  Upload,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import {
  assetSchema,
  browseSchema,
  fmtDuration,
  fmtSize,
  folderSchema,
  uploadMedia,
  type Browse,
  type MediaAsset,
  type MediaFolder,
} from "@/lib/media-schemas";
import {
  AUDIO_EXTS,
  extOf,
  IMAGE_EXTS,
  IMAGE_MAX_MB,
  MEDIA_MAX_MB,
} from "@/lib/upload-types";
import { AudioPlayer, MediaImage } from "./audio-player";
import { LiveTranscript } from "./live-transcript";
import { useUploadMode } from "./media-picker";

type Uploading = { key: string; name: string; pct: number; error?: string };

export function MediaLibrary() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const folderId = params.get("folder");
  const [data, setData] = useState<Browse | null>(null);
  const [queue, setQueue] = useState<Uploading[]>([]);
  const [folderDlg, setFolderDlg] = useState<{
    id?: string;
    name: string;
    description: string;
  } | null>(null);
  const [editAsset, setEditAsset] = useState<MediaAsset | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const upload = useUploadMode();
  const fileRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  const load = useCallback(async () => {
    try {
      setData(
        await api(
          `/media/browse${folderId ? `?folder_id=${folderId}` : ""}`,
          browseSchema,
        ),
      );
    } catch (e) {
      toast.error(
        e instanceof Error ? e.message : "Gagal memuat Media Library",
      );
      if (folderId) router.replace(pathname);
    }
  }, [folderId, pathname, router]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- memuat isi folder saat folder berubah
    void load();
  }, [load]);

  const goto = (id: string | null) =>
    router.push(id ? `${pathname}?folder=${id}` : pathname);

  async function handleFiles(files: File[]) {
    if (!upload || upload.mode === "unavailable") {
      toast.error("Upload belum tersedia: penyimpanan file belum terhubung.");
      return;
    }
    const items = files.map((f, i) => {
      const ext = extOf(f.name);
      const isAudio = AUDIO_EXTS.includes(ext);
      let error: string | undefined;
      if (!isAudio && !IMAGE_EXTS.includes(ext))
        error = "Format tidak didukung";
      else if (f.size > (isAudio ? MEDIA_MAX_MB : IMAGE_MAX_MB) * 1024 * 1024)
        error = `Maksimal ${isAudio ? MEDIA_MAX_MB : IMAGE_MAX_MB} MB`;
      return {
        file: f,
        item: { key: `${Date.now()}-${i}`, name: f.name, pct: 0, error },
      };
    });
    setQueue((q) => [...items.map((x) => x.item), ...q]);
    let ok = 0;
    for (const { file, item } of items) {
      if (item.error) continue;
      try {
        await uploadMedia(file, {
          folderId,
          mode: upload.mode,
          userId: upload.userId,
          onPct: (pct) =>
            setQueue((q) =>
              q.map((x) => (x.key === item.key ? { ...x, pct } : x)),
            ),
        });
        ok++;
        setQueue((q) => q.filter((x) => x.key !== item.key));
      } catch (e) {
        const msg = e instanceof Error ? e.message : "Upload gagal";
        setQueue((q) =>
          q.map((x) => (x.key === item.key ? { ...x, error: msg } : x)),
        );
      }
    }
    if (ok) toast.success(`${ok} file diupload`);
    await load();
  }

  async function saveFolder() {
    if (!folderDlg) return;
    try {
      if (folderDlg.id) {
        await api(`/media/folders/${folderDlg.id}`, folderSchema, {
          method: "PATCH",
          body: { name: folderDlg.name, description: folderDlg.description },
        });
      } else {
        await api("/media/folders", folderSchema, {
          method: "POST",
          body: {
            name: folderDlg.name,
            description: folderDlg.description || null,
            parent_id: folderId,
          },
        });
      }
      setFolderDlg(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menyimpan folder");
    }
  }

  async function deleteFolder(f: MediaFolder) {
    if (!window.confirm(`Hapus folder ${f.name}?`)) return;
    try {
      await api(`/media/folders/${f.id}`, null, { method: "DELETE" });
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menghapus folder");
    }
  }

  async function saveAsset() {
    if (!editAsset) return;
    try {
      await api(`/media/assets/${editAsset.id}`, assetSchema, {
        method: "PATCH",
        body: {
          title: editAsset.title,
          transcript_ja: editAsset.transcript_ja ?? "",
          note: editAsset.note ?? "",
        },
      });
      setEditAsset(null);
      toast.success("Tersimpan");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menyimpan");
    }
  }

  async function deleteAsset(a: MediaAsset) {
    const warn = a.question_count
      ? ` File ini dipakai ${a.question_count} soal, soalnya tetap ada tapi tanpa media.`
      : "";
    if (!window.confirm(`Hapus ${a.title}?${warn}`)) return;
    try {
      await api(`/media/assets/${a.id}`, null, { method: "DELETE" });
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menghapus");
    }
  }

  const empty =
    data &&
    data.folders.length === 0 &&
    data.assets.length === 0 &&
    data.documents.length === 0 &&
    data.question_count === 0;

  return (
    <div
      className="manabi-glass manabi-shinkansen"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void handleFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <SceneBackdrop theme="shinkansen" />
      <PageHeader
        title="Media Library"
        description="Satu folder untuk semua: audio choukai (聴解), gambar, file soal yang diimport, dan soal hasil import. Buat folder dulu, lalu isi."
        actions={
          <div className="flex flex-wrap gap-2 sm:justify-end xl:flex-nowrap">
            <Button variant="outline" asChild>
              <Link
                href={`/import${folderId ? `?folder=${folderId}` : ""}`}
                data-testid="import-to-folder"
              >
                <FileUp /> Import file soal
              </Link>
            </Button>
            <Button variant="outline" asChild>
              <Link
                href={`/media/chokai${folderId ? `?folder=${folderId}` : ""}`}
              >
                <Headphones /> Import soal choukai
              </Link>
            </Button>
            <Button
              variant="outline"
              onClick={() => setFolderDlg({ name: "", description: "" })}
            >
              <FolderPlus /> Folder baru
            </Button>
            <Button
              onClick={() => fileRef.current?.click()}
              disabled={!upload || upload.mode === "unavailable"}
            >
              <Upload /> Upload
            </Button>
          </div>
        }
      />
      <input
        ref={fileRef}
        type="file"
        multiple
        hidden
        data-testid="media-file-input"
        accept={[...AUDIO_EXTS, ...IMAGE_EXTS].map((e) => `.${e}`).join(",")}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          void handleFiles(files);
        }}
      />
      {upload?.mode === "unavailable" && (
        <Alert className="mb-4">
          <AlertTitle>Upload belum tersedia</AlertTitle>
          <AlertDescription>
            Penyimpanan file belum terhubung di server.
          </AlertDescription>
        </Alert>
      )}

      <nav
        className="mb-3 flex flex-wrap items-center gap-1 text-sm"
        aria-label="Lokasi folder"
      >
        <button
          type="button"
          className="hover:underline"
          onClick={() => goto(null)}
        >
          Semua media
        </button>
        {data?.path.map((p) => (
          <span key={p.id} className="flex items-center gap-1">
            <ChevronRight className="text-muted-foreground size-3" />
            <button
              type="button"
              className="hover:underline"
              onClick={() => goto(p.id)}
            >
              {p.name}
            </button>
          </span>
        ))}
      </nav>

      <div
        className={
          dragging ? "ring-primary rounded-md ring-2 ring-offset-2" : undefined
        }
      >
        {queue.length > 0 && (
          <ul className="mb-3 space-y-1">
            {queue.map((u) => (
              <li
                key={u.key}
                className="bg-card flex items-center gap-2 rounded-md border p-2 text-sm"
              >
                {u.error ? null : <Loader2 className="size-4 animate-spin" />}
                <span className="flex-1 truncate">{u.name}</span>
                <span
                  className={
                    u.error
                      ? "text-destructive text-xs"
                      : "text-muted-foreground text-xs"
                  }
                >
                  {u.error ?? `${u.pct}%`}
                </span>
              </li>
            ))}
          </ul>
        )}

        {data === null ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-14" />
            ))}
          </div>
        ) : empty ? (
          <Card>
            <CardContent className="text-muted-foreground py-10 text-center text-sm">
              Folder ini kosong. Tarik file audio (mp3, m4a, wav, ogg) atau
              gambar (jpg, png, webp) ke sini, atau tekan Upload.
              <br />
              Saran: buat folder per tes, misalnya &quot;N1 2023 Juli&quot;,
              lalu subfolder per mondai.
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            {data.folders.length > 0 && (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {data.folders.map((f) => (
                  <div
                    key={f.id}
                    className="bg-card hover:bg-card/95 flex items-center gap-2 rounded-md border p-3 shadow-sm"
                  >
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      onClick={() => goto(f.id)}
                    >
                      <Folder className="size-5 shrink-0 text-amber-500" />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">
                          {f.name}
                        </span>
                        <span className="text-muted-foreground text-xs">
                          {[
                            `${f.asset_count} media`,
                            f.document_count
                              ? `${f.document_count} dokumen`
                              : "",
                            f.question_count ? `${f.question_count} soal` : "",
                            f.folder_count ? `${f.folder_count} folder` : "",
                          ]
                            .filter(Boolean)
                            .join(", ")}
                        </span>
                      </span>
                    </button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Ubah folder ${f.name}`}
                      onClick={() =>
                        setFolderDlg({
                          id: f.id,
                          name: f.name,
                          description: f.description ?? "",
                        })
                      }
                    >
                      <Pencil />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Hapus folder ${f.name}`}
                      onClick={() => void deleteFolder(f)}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                ))}
              </div>
            )}
            {data.folder && (
              <div
                className="bg-card flex flex-wrap items-center gap-2 rounded-md border p-3 text-sm"
                data-testid="folder-questions"
              >
                <Library className="size-4 text-sky-700" />
                <span className="flex-1">
                  {data.question_count} soal di Question Bank tersimpan di
                  folder ini.
                </span>
                <Button size="sm" variant="outline" asChild>
                  <Link href={`/questions?folder_id=${data.folder.id}`}>
                    Buka soal folder ini
                  </Link>
                </Button>
                <Button size="sm" variant="outline" asChild>
                  <Link href={`/import?folder=${data.folder.id}`}>
                    <FileUp /> Import file soal ke sini
                  </Link>
                </Button>
              </div>
            )}
            {data.documents.length > 0 && (
              <div className="space-y-1">
                <p className="text-sm font-medium">File soal yang diimport</p>
                <ul
                  className="bg-card divide-y rounded-md border"
                  data-testid="folder-documents"
                >
                  {data.documents.map((d) => (
                    <li
                      key={d.id}
                      className="flex items-center gap-2 p-3 text-sm"
                    >
                      <FileText className="size-4 shrink-0 text-violet-600" />
                      <span className="min-w-0 flex-1 truncate font-medium">
                        {d.filename}
                      </span>
                      <span className="text-muted-foreground hidden text-xs sm:inline">
                        {d.page_count ? `${d.page_count} hlm · ` : ""}
                        {d.status}
                      </span>
                      <Badge variant="secondary">
                        {d.question_count} soal
                      </Badge>
                      <Button size="sm" variant="ghost" asChild>
                        <Link href={`/import?doc=${d.id}`}>Proses</Link>
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {data.assets.length > 0 && (
              <ul
                className="bg-card divide-y rounded-md border"
                data-testid="asset-list"
              >
                {data.assets.map((a) => (
                  <li key={a.id} className="p-3">
                    <div className="flex items-center gap-2">
                      {a.kind === "audio" ? (
                        <Music className="size-4 shrink-0 text-sky-600" />
                      ) : (
                        <ImageIcon className="size-4 shrink-0 text-emerald-600" />
                      )}
                      <button
                        type="button"
                        className="min-w-0 flex-1 truncate text-left font-medium hover:underline"
                        onClick={() => setOpen(open === a.id ? null : a.id)}
                      >
                        {a.title}
                      </button>
                      <span className="text-muted-foreground hidden text-xs sm:inline">
                        {[
                          fmtDuration(a.duration_seconds),
                          fmtSize(a.size_bytes),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                      {a.question_count > 0 && (
                        <Badge variant="secondary">
                          {a.question_count} soal
                        </Badge>
                      )}
                      {a.transcript_ja && (
                        <Badge variant="outline">ada skrip</Badge>
                      )}
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Ubah ${a.title}`}
                        onClick={() => setEditAsset(a)}
                      >
                        <Pencil />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Hapus ${a.title}`}
                        onClick={() => void deleteAsset(a)}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                    {open === a.id && (
                      <div className="mt-2 space-y-2">
                        {a.kind === "audio" ? (
                          <>
                            <AudioPlayer assetId={a.id} audioRef={audioRef} />
                            <LiveTranscript
                              asset={a}
                              audioRef={audioRef}
                              onUpdated={(n) =>
                                setData((d) =>
                                  d
                                    ? {
                                        ...d,
                                        assets: d.assets.map((x) =>
                                          x.id === n.id ? n : x,
                                        ),
                                      }
                                    : d,
                                )
                              }
                            />
                          </>
                        ) : (
                          <MediaImage assetId={a.id} alt={a.title} />
                        )}
                        {a.kind === "image" && a.transcript_ja && (
                          <details>
                            <summary className="cursor-pointer text-sm">
                              Skrip audio
                            </summary>
                            <p
                              className="mt-1 text-sm whitespace-pre-wrap"
                              lang="ja"
                            >
                              {a.transcript_ja}
                            </p>
                          </details>
                        )}
                        <Button size="sm" variant="outline" asChild>
                          <Link href={`/media/chokai?asset=${a.id}`}>
                            Buat soal dari{" "}
                            {a.kind === "audio" ? "audio" : "gambar"} ini
                          </Link>
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <Dialog
        open={folderDlg !== null}
        onOpenChange={(o) => !o && setFolderDlg(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {folderDlg?.id ? "Ubah folder" : "Folder baru"}
            </DialogTitle>
            <DialogDescription>
              {data?.folder
                ? `Di dalam ${data.folder.name}`
                : "Di tingkat teratas"}
            </DialogDescription>
          </DialogHeader>
          {folderDlg && (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="folder-name">Nama</Label>
                <Input
                  id="folder-name"
                  maxLength={80}
                  value={folderDlg.name}
                  onChange={(e) =>
                    setFolderDlg({ ...folderDlg, name: e.target.value })
                  }
                  placeholder="N1 2023 Juli"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="folder-desc">Keterangan (opsional)</Label>
                <Input
                  id="folder-desc"
                  maxLength={255}
                  value={folderDlg.description}
                  onChange={(e) =>
                    setFolderDlg({ ...folderDlg, description: e.target.value })
                  }
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setFolderDlg(null)}>
              Batal
            </Button>
            <Button
              onClick={() => void saveFolder()}
              disabled={!folderDlg?.name.trim()}
            >
              Simpan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={editAsset !== null}
        onOpenChange={(o) => !o && setEditAsset(null)}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              Ubah {editAsset?.kind === "audio" ? "audio" : "gambar"}
            </DialogTitle>
            <DialogDescription>{editAsset?.filename}</DialogDescription>
          </DialogHeader>
          {editAsset && (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="asset-title">Judul</Label>
                <Input
                  id="asset-title"
                  maxLength={160}
                  value={editAsset.title}
                  onChange={(e) =>
                    setEditAsset({ ...editAsset, title: e.target.value })
                  }
                />
              </div>
              {editAsset.kind === "audio" && (
                <div className="space-y-1">
                  <Label htmlFor="asset-transcript">
                    Skrip audio (opsional, tampil setelah menjawab)
                  </Label>
                  <Textarea
                    id="asset-transcript"
                    lang="ja"
                    rows={6}
                    value={editAsset.transcript_ja ?? ""}
                    onChange={(e) =>
                      setEditAsset({
                        ...editAsset,
                        transcript_ja: e.target.value,
                      })
                    }
                  />
                </div>
              )}
              <div className="space-y-1">
                <Label htmlFor="asset-note">Catatan (opsional)</Label>
                <Input
                  id="asset-note"
                  maxLength={255}
                  value={editAsset.note ?? ""}
                  onChange={(e) =>
                    setEditAsset({ ...editAsset, note: e.target.value })
                  }
                  placeholder="Sumber buku, tahun, halaman"
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditAsset(null)}>
              Batal
            </Button>
            <Button
              onClick={() => void saveAsset()}
              disabled={!editAsset?.title.trim()}
            >
              Simpan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
