"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { FolderOpen, ImageIcon, Loader2, Music, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { importConfigSchema } from "@/lib/import-schemas";
import {
  assetSchema,
  fmtDuration,
  uploadMedia,
  type MediaAsset,
  type MediaKind,
  type MediaRef,
} from "@/lib/media-schemas";
import { AUDIO_EXTS, IMAGE_EXTS } from "@/lib/upload-types";
import { AudioPlayer, MediaImage } from "./audio-player";
import { useI18n } from "@/lib/i18n/auth-i18n";

type Selected = Pick<MediaRef, "id" | "title" | "kind"> | null;

export function useUploadMode() {
  const [mode, setMode] = useState<{
    mode: "s3" | "blob" | "direct" | "unavailable";
    userId?: string;
  } | null>(null);
  useEffect(() => {
    Promise.all([
      api("/imports/config", importConfigSchema),
      api("/users/me", z.object({ id: z.string() })),
    ])
      .then(([c, me]) => setMode({ mode: c.upload_mode, userId: me.id }))
      .catch(() => setMode({ mode: "unavailable" }));
  }, []);
  return mode;
}

/** Memilih audio/gambar dari Media Library (atau upload baru) untuk ditempel ke soal. */
export function MediaPicker({
  kind,
  value,
  onChange,
  folderId,
  allowUpload = false,
}: {
  kind: MediaKind;
  value: Selected;
  onChange: (v: Selected) => void;
  folderId?: string | null;
  /** Upload file baru hanya di alat Content Studio. Modul lain memakai picker baca-saja (file yang sudah ada). */
  allowUpload?: boolean;
}) {
  const { t: tx } = useI18n();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [items, setItems] = useState<MediaAsset[] | null>(null);
  const [uploading, setUploading] = useState<number | null>(null);
  const upload = useUploadMode();
  const fileRef = useRef<HTMLInputElement>(null);
  const label = tx(kind === "audio" ? "media.kindLabel.audio" : "media.kindLabel.image");

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      api(
        `/media/assets?kind=${kind}&limit=100${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ""}`,
        z.array(assetSchema),
      )
        .then(setItems)
        .catch(() => setItems([]));
    }, 200);
    return () => clearTimeout(t);
  }, [open, q, kind]);

  async function onFile(file: File) {
    if (!upload || upload.mode === "unavailable") {
      toast.error(tx("media.upload_belum_tersedia_penyimpanan_file"));
      return;
    }
    setUploading(0);
    try {
      const a = await uploadMedia(file, {
        folderId,
        mode: upload.mode,
        userId: upload.userId,
        onPct: setUploading,
      });
      onChange({ id: a.id, title: a.title, kind: a.kind });
      setOpen(false);
      toast.success(tx("media.title_tersimpan_di_media_library", { title: a.title }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("media.upload_gagal"));
    } finally {
      setUploading(null);
    }
  }

  return (
    <div className="space-y-2">
      {value ? (
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            {kind === "audio" ? (
              <AudioPlayer assetId={value.id} title={value.title} />
            ) : (
              <MediaImage
                assetId={value.id}
                alt={value.title}
                className="max-h-48"
              />
            )}
          </div>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            onClick={() => onChange(null)}
            aria-label={tx("media.lepas_label", { label })}
          >
            <X />
          </Button>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setOpen(true)}
        >
          <FolderOpen />{" "}
          {value ? tx("media.ganti_label", { label }) : tx("media.pilih_label_dari_media_library", { label })}
        </Button>
        {allowUpload && (
          <>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={uploading !== null}
          onClick={() => fileRef.current?.click()}
        >
          {uploading !== null ? (
            <Loader2 className="animate-spin" />
          ) : (
            <Upload />
          )}
          {uploading !== null
            ? tx("media.mengupload_uploading", { uploading })
            : tx("media.upload_label_baru", { label })}
        </Button>
        <input
          ref={fileRef}
          type="file"
          hidden
          accept={(kind === "audio" ? AUDIO_EXTS : IMAGE_EXTS)
            .map((e) => `.${e}`)
            .join(",")}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void onFile(f);
          }}
        />
          </>
        )}
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{tx("media.pickTitle", { label })}</DialogTitle>
            <DialogDescription>
              {tx("media.file_dari")}{" "}
              <Link href="/resources/content-studio/files" className="underline">
                {tx("media.media_library")}
              </Link>{" "}
              milikmu.
            </DialogDescription>
          </DialogHeader>
          <Input
            placeholder={tx("media.cari_judul_atau_nama_file")}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <div className="max-h-80 space-y-1 overflow-y-auto">
            {items === null ? (
              <Loader2 className="mx-auto animate-spin" />
            ) : items.length === 0 ? (
              <p className="text-muted-foreground py-6 text-center text-sm">
                {tx("media.noneYet", { label })}
              </p>
            ) : (
              items.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  className="hover:bg-muted flex w-full items-center gap-2 rounded-md p-2 text-left text-sm"
                  onClick={() => {
                    onChange({ id: a.id, title: a.title, kind: a.kind });
                    setOpen(false);
                  }}
                >
                  {a.kind === "audio" ? (
                    <Music className="size-4 shrink-0" />
                  ) : (
                    <ImageIcon className="size-4 shrink-0" />
                  )}
                  <span className="min-w-0 flex-1 truncate">{a.title}</span>
                  <span className="text-muted-foreground text-xs">
                    {fmtDuration(a.duration_seconds)}
                    {a.question_count ? tx("media.question_count_soal", { question_count: a.question_count }) : ""}
                  </span>
                </button>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
