"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  FileUp,
  Film,
  Folder,
  FolderPlus,
  Headphones,
  ImageIcon,
  Images,
  LayoutGrid,
  Library,
  Loader2,
  Music,
  Pencil,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { BrushLine, VkOrnaments } from "@/components/cards/vk-dashboard";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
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
  VIDEO_EXTS,
  VIDEO_MAX_MB,
} from "@/lib/upload-types";
import { MediaImage } from "./audio-player";
import { LiveTranscript } from "./live-transcript";
import { TranscriptionPanel } from "./transcription/transcription-panel";
import { useUploadMode } from "./media-picker";
import { tNow, useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";
import { useAuth } from "@/components/auth/auth-provider";

type Uploading = { key: string; name: string; pct: number; error?: string };
type TabKey = "all" | "image" | "audio" | "video" | "document";
type SortKey = "newest" | "oldest" | "name";

const PAGE_SIZE = 8;
// Video disimpan sebagai sumber transkripsi (AI Transcription & Topic Segmentation).
const TABS: { key: TabKey; icon: typeof LayoutGrid }[] = [
  { key: "all", icon: LayoutGrid },
  { key: "image", icon: ImageIcon },
  { key: "audio", icon: Headphones },
  { key: "video", icon: Film },
  { key: "document", icon: FileText },
];

export function MediaLibrary() {
  const { t: tx } = useI18n();
  const { t: tr, locale } = useI18n();
  const params = useSearchParams();
  // Upload, ubah, hapus, dan proses file hanya untuk admin (Content Studio). Backend tetap menolak dengan 403.
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const router = useRouter();
  const pathname = usePathname();
  const folderId = params.get("folder");
  const [data, setData] = useState<Browse | null>(null);
  const [queue, setQueue] = useState<Uploading[]>([]);
  const [folderDlg, setFolderDlg] = useState<{
    id?: string;
    name: string;
    description: string;
    level: string;
  } | null>(null);
  const [editAsset, setEditAsset] = useState<MediaAsset | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<TabKey>("all");
  const [sort, setSort] = useState<SortKey>("newest");
  const [page, setPage] = useState(1);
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
        e instanceof Error ? e.message : tNow("media.gagal_memuat_media_library"),
      );
      if (folderId) router.replace(pathname);
    }
  }, [folderId, pathname, router]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- memuat isi folder saat folder berubah
    void load();
  }, [load]);

  const goto = (id: string | null) => {
    setPage(1);
    setOpen(null);
    router.push(id ? `${pathname}?folder=${id}` : pathname);
  };

  async function handleFiles(files: File[]) {
    if (!upload || upload.mode === "unavailable") {
      toast.error(tx("media.upload_belum_tersedia_penyimpanan_file"));
      return;
    }
    const items = files.map((f, i) => {
      const ext = extOf(f.name);
      const isAudio = AUDIO_EXTS.includes(ext);
      const isVideo = VIDEO_EXTS.includes(ext);
      const maxMb = isAudio ? MEDIA_MAX_MB : isVideo ? VIDEO_MAX_MB : IMAGE_MAX_MB;
      let error: string | undefined;
      if (!isAudio && !isVideo && !IMAGE_EXTS.includes(ext))
        error = tx("media.format_tidak_didukung");
      else if (f.size > maxMb * 1024 * 1024)
        error = tx("media.maksimal_mb_mb", { mb: maxMb });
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
        const msg = e instanceof Error ? e.message : tx("media.upload_gagal");
        setQueue((q) =>
          q.map((x) => (x.key === item.key ? { ...x, error: msg } : x)),
        );
      }
    }
    if (ok) toast.success(tx("media.ok_file_diupload", { ok }));
    await load();
  }

  async function saveFolder() {
    if (!folderDlg) return;
    try {
      if (folderDlg.id) {
        await api(`/media/folders/${folderDlg.id}`, folderSchema, {
          method: "PATCH",
          body: {
            name: folderDlg.name,
            description: folderDlg.description,
            jlpt_level: folderDlg.level ? Number(folderDlg.level) : null,
          },
        });
      } else {
        await api("/media/folders", folderSchema, {
          method: "POST",
          body: {
            name: folderDlg.name,
            description: folderDlg.description || null,
            parent_id: folderId,
            jlpt_level: folderDlg.level ? Number(folderDlg.level) : null,
          },
        });
      }
      setFolderDlg(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("media.gagal_menyimpan_folder"));
    }
  }

  async function deleteFolder(f: MediaFolder) {
    if (!window.confirm(tx("media.hapus_folder_name", { name: f.name }))) return;
    try {
      await api(`/media/folders/${f.id}`, null, { method: "DELETE" });
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("media.gagal_menghapus_folder"));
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
      toast.success(tx("media.tersimpan"));
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("media.gagal_menyimpan"));
    }
  }

  async function deleteAsset(a: MediaAsset) {
    const warn = a.question_count
      ? tx("media.file_ini_dipakai_question_count", { question_count: a.question_count })
      : "";
    if (!window.confirm(tx("media.hapus_title_warn", { title: a.title, warn }))) return;
    try {
      await api(`/media/assets/${a.id}`, null, { method: "DELETE" });
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("media.gagal_menghapus"));
    }
  }

  const empty =
    data &&
    data.folders.length === 0 &&
    data.assets.length === 0 &&
    data.documents.length === 0 &&
    data.question_count === 0;

  const q = search.trim().toLowerCase();
  const match = (s: string) => !q || s.toLowerCase().includes(q);
  const folders = (data?.folders ?? []).filter((f) => match(f.name));
  const documents = (data?.documents ?? []).filter((d) => match(d.filename));
  const allAssets = (data?.assets ?? []).filter(
    (a) => match(a.title) || match(a.filename),
  );
  const counts = {
    all: allAssets.length + documents.length,
    image: allAssets.filter((a) => a.kind === "image").length,
    audio: allAssets.filter((a) => a.kind === "audio").length,
    video: allAssets.filter((a) => a.kind === "video").length,
    document: documents.length,
  };
  const assets = allAssets
    .filter((a) => tab === "all" || a.kind === tab)
    .sort((a, b) =>
      sort === "name"
        ? a.title.localeCompare(b.title)
        : sort === "oldest"
          ? a.created_at.localeCompare(b.created_at)
          : b.created_at.localeCompare(a.created_at),
    );
  const showAssets = tab !== "document";
  const showDocs = tab === "all" || tab === "document";
  const pageCount = Math.max(1, Math.ceil(assets.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const pageAssets = assets.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE,
  );
  const openAsset = data?.assets.find((a) => a.id === open) ?? null;
  const pill =
    "h-11 rounded-full border bg-white/90 px-5 font-semibold text-[#a3172a] shadow-sm hover:bg-white dark:bg-white/10 dark:text-[#ffb3b9]";

  return (
    <div
      className="manabi-glass manabi-omatsuri manabi-media relative"
      onDragOver={(e) => {
        e.preventDefault();
        if (isAdmin) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (isAdmin) void handleFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <SceneBackdrop theme="media-fuji" />
      <VkOrnaments />

      {/* Hero gaya Kosakata & Kanji */}
      <header className="flex flex-col gap-4 pt-16 pb-6 sm:pt-20 lg:pt-[clamp(4rem,7vw,6.5rem)]">
        <div>
          <div className="flex items-center gap-4">
            <span
              aria-hidden
              className="vk-red grid size-16 shrink-0 place-items-center rounded-2xl text-white sm:size-[76px]"
            >
              <Images className="size-8 sm:size-9" />
            </span>
            <div className="vk-hero-shadow min-w-0">
              <h1 className="font-serif text-3xl leading-tight font-semibold text-[#2a1a22] sm:text-[42px] dark:text-white">
                {tr("hero.media.title")}
              </h1>
              <p
                lang={locale === "ja" ? "en" : "ja"}
                data-testid="media-title-ja"
                className="flex items-center gap-3 text-[#a3172a] dark:text-[#ffb3b9]"
              >
                <span className="font-serif-jp text-lg tracking-[0.08em] whitespace-nowrap sm:text-xl sm:tracking-[0.12em]">
                  {tr("hero.media.sub")}
                </span>
                <BrushLine className="h-3 w-12 shrink-0 sm:w-32" />
              </p>
            </div>
          </div>
          <p className="vk-hero-shadow mt-3 max-w-2xl text-sm font-medium text-[#3a2a30] dark:text-white/85">
            {tr("hero.media.desc")}
          </p>
        </div>
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
          <div className="flex flex-1 gap-2">
            <div className="relative max-w-md flex-1">
              <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2" />
              <Input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder={tx("media.cari_media_folder_atau_dokumen")}
                aria-label={tx("media.cari_media")}
                className="h-11 rounded-full pl-10 shadow-sm"
              />
            </div>
          </div>
          <div className="text-foreground flex flex-wrap gap-2">
            {isAdmin && (
              <Button variant="outline" asChild className={pill}>
                <Link href="/resources/content-studio" data-testid="open-content-studio">
                  <FileUp /> {tx("nav.item.contentStudio")}
                </Link>
              </Button>
            )}
            {isAdmin && (
              <Button variant="outline" asChild className={pill}>
                <Link
                  href={`/media/chokai${folderId ? `?folder=${folderId}` : ""}`}
                >
                  <Headphones /> {tx("media.import_soal_choukai")}
                </Link>
              </Button>
            )}
            <Button variant="outline" asChild className={pill}>
              <Link href="/resources/content-studio/choukai" data-testid="choukai-modes">
                <Headphones /> {tx("choukai.entry")}
              </Link>
            </Button>
            <Button
              variant="outline"
              className={pill}
              onClick={() => setFolderDlg({ name: "", description: "", level: "" })}
            >
              <FolderPlus /> {tx("media.folder_baru")}
            </Button>
            {isAdmin && (
              <Button
                className="vk-red h-11 rounded-full border-transparent px-5 font-semibold"
                onClick={() => fileRef.current?.click()}
                disabled={!upload || upload.mode === "unavailable"}
              >
                <Upload /> {tx("media.upload")}
              </Button>
            )}
          </div>
        </div>
      </header>
      <input
        ref={fileRef}
        type="file"
        multiple
        hidden
        data-testid="media-file-input"
        accept={[...AUDIO_EXTS, ...VIDEO_EXTS, ...IMAGE_EXTS]
          .map((e) => `.${e}`)
          .join(",")}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          void handleFiles(files);
        }}
      />
      {isAdmin && upload?.mode === "unavailable" && (
        <Alert className="mb-4 rounded-2xl">
          <AlertTitle>{tx("media.upload_belum_tersedia")}</AlertTitle>
          <AlertDescription>
            {tx("media.penyimpanan_file_belum_terhubung_di")}
          </AlertDescription>
        </Alert>
      )}

      <div
        className={cn(
          "space-y-4",
          dragging && "rounded-3xl ring-2 ring-[#bd252d] ring-offset-2",
        )}
      >
        {queue.length > 0 && (
          <ul className="space-y-1">
            {queue.map((u) => (
              <li
                key={u.key}
                className="bg-card flex items-center gap-2 rounded-2xl border p-3 text-sm"
              >
                {u.error ? null : (
                  <Loader2 className="size-4 animate-spin text-[#bd252d]" />
                )}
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


        {/* Folder */}
        <section
          aria-labelledby="media-folders-title"
          className="bg-card rounded-3xl border p-4 sm:p-6"
        >
          <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2
                id="media-folders-title"
                className="flex items-baseline gap-2 font-serif text-xl font-semibold text-[#2a1a22] dark:text-white"
              >
                {tx("media.folder_media")}
                <span
                  lang="ja"
                  className="font-serif-jp text-sm font-normal text-[#a3172a] dark:text-[#ffb3b9]"
                >
                  フォルダ
                </span>
              </h2>
              <nav
                className="text-muted-foreground mt-1 flex flex-wrap items-center gap-1 text-sm"
                aria-label={tx("media.lokasi_folder")}
              >
                <button
                  type="button"
                  className="hover:text-[#a3172a] hover:underline"
                  onClick={() => goto(null)}
                >
                  {tx("media.semua_media")}
                </button>
                {data?.path.map((p) => (
                  <span key={p.id} className="flex items-center gap-1">
                    <ChevronRight className="size-3" />
                    <button
                      type="button"
                      className="hover:text-[#a3172a] hover:underline"
                      onClick={() => goto(p.id)}
                    >
                      {p.name}
                    </button>
                  </span>
                ))}
              </nav>
            </div>
          </div>

          {data === null ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-16 rounded-2xl" />
              ))}
            </div>
          ) : folders.length === 0 ? (
            <p className="text-muted-foreground rounded-2xl border border-dashed bg-white/50 p-4 text-center text-sm dark:bg-white/5">
              {q
                ? tx("media.tidak_ada_folder_yang_cocok")
                : tx("ml.noSubfolders")}
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {folders.map((f) => (
                <div
                  key={f.id}
                  className="flex min-w-0 items-center gap-2 rounded-2xl border border-[#f1d6cb] bg-white/75 p-3 shadow-sm transition hover:bg-white dark:border-white/10 dark:bg-white/5 dark:hover:bg-white/10"
                >
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    onClick={() => goto(f.id)}
                  >
                    <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-amber-50 dark:bg-amber-400/10">
                      <Folder className="size-6 fill-amber-300/70 text-amber-500" />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">
                        {f.name}
                      </span>
                      <span className="text-muted-foreground text-xs">
                        {[
                          tx("media.asset_count_media", { asset_count: f.asset_count }),
                          f.document_count ? tx("media.document_count_dokumen", { document_count: f.document_count }) : "",
                          f.question_count ? tx("media.question_count_soal", { question_count: f.question_count }) : "",
                          f.folder_count ? tx("media.folder_count_folder", { folder_count: f.folder_count }) : "",
                        ]
                          .filter(Boolean)
                          .join(", ")}
                      </span>
                    </span>
                  </button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="rounded-full"
                    aria-label={tx("media.ubah_folder_name", { name: f.name })}
                    onClick={() =>
                      setFolderDlg({
                        id: f.id,
                        name: f.name,
                        description: f.description ?? "",
                        level: f.jlpt_level ? String(f.jlpt_level) : "",
                      })
                    }
                  >
                    <Pencil />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="rounded-full"
                    aria-label={tx("media.hapus_folder_name2", { name: f.name })}
                    onClick={() => void deleteFolder(f)}
                  >
                    <Trash2 />
                  </Button>
                </div>
              ))}
            </div>
          )}

          {data?.folder && (
            <div
              className="mt-4 flex flex-wrap items-center gap-2 rounded-2xl border border-[#f1d6cb] bg-[#fff7f0]/80 p-3 text-sm dark:border-white/10 dark:bg-white/5"
              data-testid="folder-questions"
            >
              <span className="grid size-9 place-items-center rounded-xl bg-white/85 text-[#bd252d] shadow-sm">
                <Library className="size-4" />
              </span>
              <span className="flex-1">
                {data.question_count} {tx("media.soal_di_question_bank_tersimpan")}
              </span>
              <Button size="sm" variant="outline" asChild className="rounded-full">
                <Link href="/resources/question-bank">{tx("media.buka_soal_folder_ini")}</Link>
              </Button>
              {isAdmin && (
                <Button
                  size="sm"
                  variant="outline"
                  asChild
                  className="rounded-full"
                >
                  <Link href={`/import?folder=${data.folder.id}`}>
                    <FileUp /> {tx("media.import_file_soal_ke_sini")}
                  </Link>
                </Button>
              )}
            </div>
          )}
        </section>

        {/* Media */}
        <section
          aria-labelledby="media-all-title"
          className="bg-card rounded-3xl border p-4 sm:p-6"
        >
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2
                id="media-all-title"
                className="flex items-baseline gap-2 font-serif text-xl font-semibold text-[#2a1a22] dark:text-white"
              >
                {data?.folder ? tx("media.media_di_folder_ini") : tx("media.media_tanpa_folder")}
                <span
                  lang="ja"
                  className="font-serif-jp text-sm font-normal text-[#a3172a] dark:text-[#ffb3b9]"
                >
                  メディア
                </span>
              </h2>
              <p className="text-muted-foreground text-sm">
                {tx("media.klik_kartu_untuk_memutar_audio")}
              </p>
            </div>
            <label className="text-muted-foreground flex items-center gap-2 text-sm">
              {tx("media.urutkan")}
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as SortKey)}
                className="text-foreground h-9 rounded-full border px-3 text-sm"
                aria-label={tx("media.urutkan_media")}
              >
                <option value="newest">{tx("media.terbaru")}</option>
                <option value="oldest">{tx("media.terlama")}</option>
                <option value="name">{tx("media.nama_a_z")}</option>
              </select>
            </label>
          </div>

          <div
            role="tablist"
            aria-label={tx("media.jenis_media")}
            className="mb-4 flex flex-wrap gap-2"
          >
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                onClick={() => {
                  setTab(t.key);
                  setPage(1);
                }}
                className={cn(
                  "flex h-10 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition",
                  tab === t.key
                    ? "vk-red border-transparent text-white"
                    : "border-[#f1d6cb] bg-white/80 text-[#5a3a40] hover:bg-white dark:border-white/10 dark:bg-white/5 dark:text-white/80",
                )}
              >
                <t.icon className="size-4" />
                {tr(`media.tab.${t.key}` as I18nKey)}
                <span
                  className={cn(
                    "rounded-full px-1.5 text-xs",
                    tab === t.key
                      ? "bg-white/25"
                      : "bg-[#fbe9e4] text-[#a3172a] dark:bg-white/10 dark:text-[#ffb3b9]",
                  )}
                >
                  {counts[t.key]}
                </span>
              </button>
            ))}
          </div>

          {data === null ? (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="aspect-[4/3] rounded-2xl" />
              ))}
            </div>
          ) : empty ? (
            <p className="text-muted-foreground rounded-2xl border border-dashed bg-white/50 px-4 py-10 text-center text-sm dark:bg-white/5">
              {tx("media.folder_ini_kosong_tarik_file")}
            </p>
          ) : (
            <div className="space-y-4">
              {showAssets &&
                (assets.length === 0 ? (
                  <p className="text-muted-foreground rounded-2xl border border-dashed bg-white/50 p-4 text-center text-sm dark:bg-white/5">
                    {q
                      ? tx("media.tidak_ada_media_yang_cocok")
                      : tx("media.belum_ada_media_jenis_ini")}
                  </p>
                ) : (
                  <ul
                    className="grid grid-cols-2 gap-3 lg:grid-cols-4"
                    data-testid="asset-list"
                  >
                    {pageAssets.map((a) => (
                      <li
                        key={a.id}
                        className={cn(
                          "group relative aspect-[4/3] overflow-hidden rounded-2xl border shadow-sm",
                          open === a.id &&
                            "ring-2 ring-[#bd252d] ring-offset-2 ring-offset-transparent",
                        )}
                      >
                        <button
                          type="button"
                          className="absolute inset-0 text-left"
                          aria-label={tx("media.buka_title", { title: a.title })}
                          aria-expanded={open === a.id}
                          onClick={() => setOpen(open === a.id ? null : a.id)}
                        >
                          {a.kind === "image" ? (
                            <MediaImage
                              assetId={a.id}
                              alt={a.title}
                              className="size-full max-h-none rounded-none border-0 object-cover"
                            />
                          ) : (
                            <span className="grid size-full place-items-center bg-[linear-gradient(135deg,#fbe3dc,#f6c9c0_55%,#e9a9a2)] dark:bg-[linear-gradient(135deg,#3a2228,#2a181c)]">
                              <span className="grid size-14 place-items-center rounded-2xl bg-white/85 text-[#bd252d] shadow-sm">
                                {a.kind === "video" ? (
                                  <Film className="size-7" />
                                ) : (
                                  <Headphones className="size-7" />
                                )}
                              </span>
                            </span>
                          )}
                          <span className="absolute inset-x-0 bottom-0 flex items-end gap-2 bg-gradient-to-t from-black/70 via-black/35 to-transparent px-3 pt-8 pb-2.5 text-white">
                            {a.kind === "audio" ? (
                              <Music className="mb-0.5 size-4 shrink-0" />
                            ) : a.kind === "video" ? (
                              <Film className="mb-0.5 size-4 shrink-0" />
                            ) : (
                              <ImageIcon className="mb-0.5 size-4 shrink-0" />
                            )}
                            <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                              {a.title}
                            </span>
                            <span className="shrink-0 text-xs font-semibold">
                              {a.kind !== "image" && a.duration_seconds
                                ? fmtDuration(a.duration_seconds)
                                : fmtSize(a.size_bytes)}
                            </span>
                          </span>
                        </button>
                        <span className="absolute top-2 left-2 flex gap-1">
                          {a.question_count > 0 && (
                            <Badge className="rounded-full bg-white/90 text-[#a3172a]">
                              {a.question_count} {tx("media2.soal")}
                            </Badge>
                          )}
                          {a.transcript_ja && (
                            <Badge className="rounded-full bg-white/90 text-[#5a3a40]">
                              {tx("media.ada_skrip")}
                            </Badge>
                          )}
                          {a.used_in.length > 0 && (
                            <Badge
                              className="rounded-full bg-white/90 text-emerald-800"
                              title={a.used_in.map((u) => `${u.title ?? a.title} (${tx(`cs.stage.${u.publish_status === "published" ? "published" : "uploaded"}` as I18nKey)})`).join(", ")}
                              data-testid="asset-used-in"
                            >
                              {a.used_in.some((u) => u.publish_status === "published") ? tx("ml.published") : tx("ml.inContent")}
                            </Badge>
                          )}
                        </span>
                        {isAdmin && <span className="absolute top-2 right-2 flex gap-1 opacity-100 transition sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="rounded-full bg-white/85 text-[#5a3a40] hover:bg-white"
                            aria-label={tx("media.ubah_title", { title: a.title })}
                            onClick={() => setEditAsset(a)}
                          >
                            <Pencil />
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="rounded-full bg-white/85 text-[#5a3a40] hover:bg-white"
                            aria-label={tx("media.hapus_title", { title: a.title })}
                            onClick={() => void deleteAsset(a)}
                          >
                            <Trash2 />
                          </Button>
                        </span>}
                      </li>
                    ))}
                  </ul>
                ))}

              {showAssets && openAsset && (
                <div
                  className="space-y-3 rounded-2xl border border-[#f1d6cb] bg-white/80 p-4 dark:border-white/10 dark:bg-white/5"
                  data-testid="asset-detail"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="grid size-9 place-items-center rounded-xl bg-white text-[#bd252d] shadow-sm">
                      {openAsset.kind === "audio" ? (
                        <Music className="size-4" />
                      ) : openAsset.kind === "video" ? (
                        <Film className="size-4" />
                      ) : (
                        <ImageIcon className="size-4" />
                      )}
                    </span>
                    <p className="min-w-0 flex-1 truncate font-semibold">
                      {openAsset.title}
                    </p>
                    <span className="text-muted-foreground text-xs">
                      {[
                        fmtDuration(openAsset.duration_seconds),
                        fmtSize(openAsset.size_bytes),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="rounded-full"
                      onClick={() => setOpen(null)}
                    >
                      {tx("media.tutup")}
                    </Button>
                  </div>
                  {openAsset.kind === "image" ? (
                    <>
                      <MediaImage assetId={openAsset.id} alt={openAsset.title} />
                      {openAsset.transcript_ja && (
                        <details>
                          <summary className="cursor-pointer text-sm">
                            {tx("media.skrip_audio")}
                          </summary>
                          <p className="mt-1 text-sm whitespace-pre-wrap" lang="ja">
                            {openAsset.transcript_ja}
                          </p>
                        </details>
                      )}
                      <Button size="sm" variant="outline" asChild className="rounded-full">
                        <Link href={`/media/chokai?asset=${openAsset.id}`}>
                          {tr("media.createFrom.image")}
                        </Link>
                      </Button>
                    </>
                  ) : (
                    <>
                    <Button size="sm" variant="outline" asChild className="mb-2 rounded-full">
                      <Link href="/resources/content-studio/choukai">
                        <Headphones /> {tx("choukai.entryFromAudio")}
                      </Link>
                    </Button>
                    <TranscriptionPanel
                      key={openAsset.id}
                      asset={openAsset}
                      audioRef={audioRef}
                      mediaTab={
                        openAsset.kind === "audio" ? (
                          <>
                            <LiveTranscript
                              asset={openAsset}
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
                            <Button size="sm" variant="outline" asChild className="rounded-full">
                              <Link href={`/media/chokai?asset=${openAsset.id}`}>
                                {tr("media.createFrom.audio")}
                              </Link>
                            </Button>
                          </>
                        ) : null
                      }
                    />
                    </>
                  )}
                </div>
              )}

              {showAssets && assets.length > PAGE_SIZE && (
                <footer className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">
                    {tr("media.showing", {
                      from: (safePage - 1) * PAGE_SIZE + 1,
                      to: Math.min(safePage * PAGE_SIZE, assets.length),
                      total: assets.length,
                    })}
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      className="rounded-full"
                      aria-label={tx("media.halaman_sebelumnya")}
                      disabled={safePage <= 1}
                      onClick={() => setPage(safePage - 1)}
                    >
                      <ChevronLeft />
                    </Button>
                    {Array.from({ length: pageCount }, (_, i) => i + 1).map(
                      (n) => (
                        <button
                          key={n}
                          type="button"
                          aria-current={n === safePage ? "page" : undefined}
                          onClick={() => setPage(n)}
                          className={cn(
                            "grid size-8 place-items-center rounded-full text-sm font-semibold",
                            n === safePage
                              ? "vk-red text-white"
                              : "hover:bg-white/80 dark:hover:bg-white/10",
                          )}
                        >
                          {n}
                        </button>
                      ),
                    )}
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      className="rounded-full"
                      aria-label={tx("media.halaman_berikutnya")}
                      disabled={safePage >= pageCount}
                      onClick={() => setPage(safePage + 1)}
                    >
                      <ChevronRight />
                    </Button>
                  </div>
                </footer>
              )}

              {showDocs && documents.length > 0 && (
                <div className="space-y-2">
                  <p className="flex items-center gap-2 text-sm font-semibold">
                    <FileText className="size-4 text-[#bd252d]" /> {tx("media.file_soal_yang_diimport")}
                  </p>
                  <ul
                    className="divide-y overflow-hidden rounded-2xl border border-[#f1d6cb] bg-white/75 dark:border-white/10 dark:bg-white/5"
                    data-testid="folder-documents"
                  >
                    {documents.map((d) => (
                      <li
                        key={d.id}
                        className="flex items-center gap-2 p-3 text-sm"
                      >
                        <FileText className="size-4 shrink-0 text-[#a3172a]" />
                        <span className="min-w-0 flex-1 truncate font-medium">
                          {d.filename}
                        </span>
                        <span className="text-muted-foreground hidden text-xs sm:inline">
                          {d.page_count ? tx("media.page_count_hlm", { page_count: d.page_count }) : ""}
                          {d.status}
                        </span>
                        <Badge
                          variant="secondary"
                          className="rounded-full bg-[#fbe9e4] text-[#a3172a]"
                        >
                          {d.question_count} {tx("media2.soal")}
                        </Badge>
                        {isAdmin && (
                          <Button
                            size="sm"
                            variant="ghost"
                            asChild
                            className="rounded-full"
                          >
                            <Link href={`/import?doc=${d.id}`}>{tx("media.proses")}</Link>
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {tab === "document" && documents.length === 0 && (
                <p className="text-muted-foreground rounded-2xl border border-dashed bg-white/50 p-4 text-center text-sm dark:bg-white/5">
                  {tx("media.belum_ada_file_soal_yang")}
                </p>
              )}
            </div>
          )}
        </section>
      </div>

      <Dialog
        open={folderDlg !== null}
        onOpenChange={(o) => !o && setFolderDlg(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {folderDlg?.id ? tx("media.ubah_folder") : tx("media.folder_baru")}
            </DialogTitle>
            <DialogDescription>
              {data?.folder
                ? tx("media.di_dalam_name", { name: data.folder.name })
                : tx("media.di_tingkat_teratas")}
            </DialogDescription>
          </DialogHeader>
          {folderDlg && (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="folder-name">{tx("media.nama")}</Label>
                <Input
                  id="folder-name"
                  maxLength={80}
                  value={folderDlg.name}
                  onChange={(e) =>
                    setFolderDlg({ ...folderDlg, name: e.target.value })
                  }
                  placeholder={tx("media.n1_2023_juli")}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="folder-desc">{tx("media.keterangan_opsional")}</Label>
                <Input
                  id="folder-desc"
                  maxLength={255}
                  value={folderDlg.description}
                  onChange={(e) =>
                    setFolderDlg({ ...folderDlg, description: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="folder-level">{tx("media.level_folder")}</Label>
                <select
                  id="folder-level"
                  className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                  value={folderDlg.level}
                  onChange={(e) => setFolderDlg({ ...folderDlg, level: e.target.value })}
                >
                  <option value="">{tx("media.level_folder_none")}</option>
                  {[5, 4, 3, 2, 1].map((n) => (
                    <option key={n} value={String(n)}>
                      N{n}
                    </option>
                  ))}
                </select>
                <p className="text-muted-foreground text-xs">{tx("media.level_folder_hint")}</p>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setFolderDlg(null)}>
              {tx("media.batal")}
            </Button>
            <Button
              onClick={() => void saveFolder()}
              disabled={!folderDlg?.name.trim()}
            >
              {tx("media.simpan")}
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
              {tx("media.ubah")}{" "}
              {editAsset ? tr(`media.kindLabel.${editAsset.kind}` as I18nKey) : ""}
            </DialogTitle>
            <DialogDescription>{editAsset?.filename}</DialogDescription>
          </DialogHeader>
          {editAsset && (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="asset-title">{tx("media.judul")}</Label>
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
                    {tx("media.skrip_audio_opsional_tampil_setelah")}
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
                <Label htmlFor="asset-note">{tx("media.catatan_opsional")}</Label>
                <Input
                  id="asset-note"
                  maxLength={255}
                  value={editAsset.note ?? ""}
                  onChange={(e) =>
                    setEditAsset({ ...editAsset, note: e.target.value })
                  }
                  placeholder={tx("media.sumber_buku_tahun_halaman")}
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditAsset(null)}>
              {tx("media.batal")}
            </Button>
            <Button
              onClick={() => void saveAsset()}
              disabled={!editAsset?.title.trim()}
            >
              {tx("media.simpan")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
