"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  CheckCircle2,
  CloudUpload,
  FileText,
  Film,
  Folder,
  Headphones,
  ImageIcon,
  RotateCcw,
  Settings2,
  Star,
  X,
} from "lucide-react";
import {
  ExtractionModeButtons,
  type ExtractionMode,
} from "@/components/content-studio/extraction-mode-buttons";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useUploadMode } from "@/components/media/media-picker";
import { api } from "@/lib/api";
import {
  ASSET_ROLES,
  JLPT_CATEGORIES,
  JLPT_LEVELS,
  processOutSchema,
  studioDetailSchema,
  type AssetRole,
  type Category,
} from "@/lib/content-studio-schemas";
import { uploadDocument } from "@/lib/document-upload";
import { useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";
import { importConfigSchema, type ImportConfig } from "@/lib/import-schemas";
import {
  folderOptionSchema,
  uploadMedia,
  type FolderOption,
} from "@/lib/media-schemas";
import {
  AUDIO_EXTS,
  extOf,
  IMAGE_EXTS,
  IMAGE_MAX_MB,
  MAX_UPLOAD_MB,
  MEDIA_MAX_MB,
  VIDEO_EXTS,
  VIDEO_MAX_MB,
} from "@/lib/upload-types";
import { cn } from "@/lib/utils";

const k = (s: string) => s as I18nKey;
const DOC_EXTS = ["pdf", "docx", "doc", "pptx", "xlsx", "txt"];
type Kind = "document" | "audio" | "video" | "image";
type Entry = {
  key: string;
  file: File;
  kind: Kind | null;
  error: string | null;
  role: AssetRole;
  pct: number;
  state: "idle" | "uploading" | "done" | "failed";
};

function kindOf(name: string): Kind | null {
  const ext = extOf(name);
  if (DOC_EXTS.includes(ext)) return "document";
  if (AUDIO_EXTS.includes(ext)) return "audio";
  if (VIDEO_EXTS.includes(ext)) return "video";
  if (IMAGE_EXTS.includes(ext)) return "image";
  return null;
}

const LIMIT_MB: Record<Kind, number> = {
  document: MAX_UPLOAD_MB,
  audio: MEDIA_MAX_MB,
  video: VIDEO_MAX_MB,
  image: IMAGE_MAX_MB,
};
const learnable = (e: Entry) =>
  !e.error &&
  (e.kind === "document" || e.kind === "audio" || e.kind === "video");
const ALL: Category[] = JLPT_CATEGORIES.map((c) => c.id);

function defaultRole(kind: Kind | null, mainKind: Kind | null): AssetRole {
  if (kind === "audio") return "primary_audio";
  if (kind === "video") return "video_source";
  if (kind === "image") return "reference";
  return mainKind === "document" ? "answer_key" : "question_document";
}

function KindIcon({
  kind,
  className,
}: {
  kind: Kind | null;
  className?: string;
}) {
  const C =
    kind === "audio"
      ? Headphones
      : kind === "video"
        ? Film
        : kind === "image"
          ? ImageIcon
          : FileText;
  return <C className={cn("size-4 shrink-0", className)} aria-hidden />;
}

/**
 * Import & Process: satu-satunya pintu upload konten belajar baru.
 * Upload memakai jalur yang sudah ada (presigned POST ke object storage S3 lalu registrasi backend), lalu
 * metadata (level JLPT wajib, kategori target multi-select, judul) disimpan dan proses dimulai lewat
 * /content-studio/items/{id}/process. Hasil selalu DRAFT: review dan publish dilakukan admin.
 */
export function ImportPanel({ onImported }: { onImported: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const upload = useUploadMode();
  const inputRef = useRef<HTMLInputElement>(null);
  const [config, setConfig] = useState<ImportConfig | null>(null);
  const [folders, setFolders] = useState<FolderOption[] | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [main, setMain] = useState<string | null>(null);
  const [level, setLevel] = useState<number | null>(null);
  const [cats, setCats] = useState<Category[]>([]); // [] = deteksi otomatis kelima kategori
  const [title, setTitle] = useState("");
  const [folder, setFolder] = useState("");
  const [more, setMore] = useState(false);
  const [extra, setExtra] = useState({
    description: "",
    source: "",
    language: "ja",
  });
  const [rights, setRights] = useState(false);
  const [consent, setConsent] = useState(false);
  // Mode ekstraksi dipilih lewat dua tombol (tanpa AI / dengan AI); busy = mode yang sedang berjalan
  const [busyMode, setBusyMode] = useState<ExtractionMode | null>(null);
  const busy = busyMode !== null;
  const setBusy = (v: boolean) => {
    if (!v) setBusyMode(null);
  };
  const [drag, setDrag] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    let alive = true;
    api("/imports/config", importConfigSchema)
      .then((c) => alive && setConfig(c))
      .catch(() => alive && setConfig(null));
    api("/media/folders", folderOptionSchema.array())
      .then((f) => alive && setFolders(f))
      .catch(() => alive && setFolders([]));
    return () => {
      alive = false;
    };
  }, []);

  function add(files: File[]) {
    setNotice(null);
    const next = [...entries];
    for (const f of files) {
      const kind = kindOf(f.name);
      const error = !kind
        ? t("cs.wiz.unsupported")
        : f.size > LIMIT_MB[kind] * 1024 * 1024
          ? t("cs.wiz.tooLarge", { mb: LIMIT_MB[kind] })
          : null;
      next.push({
        key: `${Date.now()}-${f.name}-${next.length}`,
        file: f,
        kind,
        error,
        role: "reference",
        pct: 0,
        state: "idle",
      });
    }
    const mainEntry =
      next.find((e) => e.key === main && learnable(e)) ??
      next.find((e) => learnable(e) && e.kind === "document") ??
      next.find((e) => learnable(e));
    const mk = mainEntry?.kind ?? null;
    setMain(mainEntry?.key ?? null);
    const fresh = new Set(next.slice(entries.length).map((e) => e.key));
    setEntries(
      next.map((e) =>
        fresh.has(e.key) ? { ...e, role: defaultRole(e.kind, mk) } : e,
      ),
    );
  }

  function reset() {
    setEntries([]);
    setMain(null);
    setLevel(null);
    setCats([]);
    setTitle("");
    setFolder("");
    setExtra({ description: "", source: "", language: "ja" });
    setRights(false);
    setConsent(false);
    setTouched(false);
    setNotice(t("cs2.resetDone"));
  }

  const valid = entries.filter((e) => !e.error);
  const mainEntry = valid.find((e) => e.key === main) ?? null;
  const hasDoc = valid.some((e) => e.kind === "document");
  const storageOff =
    upload?.mode === "unavailable" || config?.upload_mode === "unavailable";
  const missing: string[] = [];
  if (!mainEntry) missing.push(t("cs2.missing.file"));
  if (!level) missing.push(t("cs2.missing.level"));
  if (!title.trim()) missing.push(t("cs2.missing.title"));
  if (!rights) missing.push(t("cs2.missing.rights"));
  const ready = missing.length === 0 && !storageOff && !!upload && !busy;

  async function start(extractionMode: ExtractionMode) {
    setTouched(true);
    const need =
      extractionMode === "ai" && hasDoc && !consent
        ? [...missing, t("cs2.missing.consent")]
        : missing;
    if (
      !ready ||
      need.length ||
      !mainEntry ||
      !upload ||
      upload.mode === "unavailable" ||
      !level
    ) {
      if (need.length)
        setNotice(t("cs2.completeFirst", { list: need.join(", ") }));
      return;
    }
    const mode = upload.mode;
    setBusyMode(extractionMode);
    setNotice(null);
    const patch = (key: string, p: Partial<Entry>) =>
      setEntries((es) => es.map((e) => (e.key === key ? { ...e, ...p } : e)));
    const order = [mainEntry, ...valid.filter((e) => e.key !== mainEntry.key)];
    const ids: Record<string, string> = {};
    for (const e of order) {
      patch(e.key, { state: "uploading", pct: 0 });
      try {
        if (e.kind === "document") {
          const doc = await uploadDocument(
            e.file,
            mode,
            upload.userId ?? null,
            folder,
            (pct) => patch(e.key, { pct }),
          );
          ids[e.key] = doc.id;
        } else {
          const a = await uploadMedia(e.file, {
            folderId: folder || null,
            mode,
            userId: upload.userId,
            onPct: (pct) => patch(e.key, { pct }),
          });
          ids[e.key] = a.id;
        }
        patch(e.key, { state: "done", pct: 100 });
      } catch (err) {
        patch(e.key, {
          state: "failed",
          error: err instanceof Error ? err.message : t("cs.wiz.uploadFailed"),
        });
        if (e.key === mainEntry.key) {
          setBusy(false);
          toast.error(t("cs.wiz.mainFailed"));
          return;
        }
      }
    }
    try {
      const src = mainEntry.kind === "document" ? "document" : "media";
      let item = await api(
        `/content-studio/by-file/${src}/${ids[mainEntry.key]}`,
        studioDetailSchema,
      );
      item = await api(`/content-studio/items/${item.id}`, studioDetailSchema, {
        method: "PATCH",
        body: {
          title: title.trim(),
          jlpt_level: level,
          target_categories: cats,
          description: extra.description || null,
          language: extra.language || null,
          source_note: extra.source || null,
        },
      });
      for (const e of order.slice(1)) {
        if (!ids[e.key]) continue;
        await api(
          `/content-studio/items/${item.id}/files`,
          studioDetailSchema,
          {
            method: "POST",
            body: {
              source: e.kind === "document" ? "document" : "media",
              file_id: ids[e.key],
              role: e.role,
            },
          },
        );
      }
      const out = await api(
        `/content-studio/items/${item.id}/process`,
        processOutSchema,
        {
          method: "POST",
          body: {
            rights_confirmed: rights,
            extraction_mode: extractionMode,
            use_ai: extractionMode === "ai",
            ai_consent: extractionMode === "ai" && consent,
          },
        },
      );
      const failed = out.started.filter((s) => s.status === "failed");
      if (failed.length)
        toast.warning(
          t("cs2.processPartial", {
            msg: failed
              .map((f) => f.message)
              .filter(Boolean)
              .join(" "),
          }),
        );
      else toast.success(t("cs2.imported"));
      onImported();
      setEntries([]);
      setMain(null);
      setTitle("");
      setTouched(false);
      setBusy(false);
      router.push(`/resources/content-studio/${item.id}`);
    } catch (err) {
      setBusy(false);
      toast.error(
        err instanceof Error ? err.message : t("cs.wiz.uploadFailed"),
      );
    }
  }

  const allOn = cats.length === ALL.length;

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      <section
        aria-labelledby="cs-import-title"
        className="cs-card p-5 sm:p-6"
        data-testid="cs-import-panel"
      >
        <div className="mb-4 flex items-start gap-3">
          <span className="cs-icon size-11!">
            <CloudUpload className="size-5" aria-hidden />
          </span>
          <div>
            <h2 id="cs-import-title" className="cs-h2 text-xl!">
              {t("cs2.importTitle")}
            </h2>
            <p className="text-sm text-[var(--cs-muted)]">
              {t("cs2.importSub")}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            add(Array.from(e.dataTransfer.files));
          }}
          disabled={busy}
          className={cn("cs-drop", drag && "cs-drop-active")}
          data-testid="cs-dropzone"
        >
          <CloudUpload
            className="size-10 text-[var(--cs-accent)]"
            aria-hidden
          />
          <span className="text-base font-semibold text-[var(--cs-title)]">
            {t("cs2.drop")}
          </span>
          <span className="text-sm text-[var(--cs-muted)]">
            {t("cs2.dropOr")}
          </span>
          <span className="mt-2 flex flex-wrap justify-center gap-1.5">
            {[
              "PDF",
              "DOCX",
              "TXT",
              t("cs2.images"),
              t("cs2.audio"),
              t("cs2.video"),
            ].map((x) => (
              <span key={x} className="cs-chip">
                {x}
              </span>
            ))}
          </span>
          <span className="mt-2 text-xs text-[var(--cs-muted)]">
            {t("cs2.limits", {
              doc: MAX_UPLOAD_MB,
              audio: MEDIA_MAX_MB,
              video: VIDEO_MAX_MB,
            })}
          </span>
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          data-testid="cs-file-input"
          accept={[...DOC_EXTS, ...AUDIO_EXTS, ...VIDEO_EXTS, ...IMAGE_EXTS]
            .map((e) => `.${e}`)
            .join(",")}
          onChange={(e) => {
            add(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
        {storageOff && (
          <p className="mt-3 text-sm text-red-700 dark:text-red-300">
            {t("cs.wiz.storageOff")}
          </p>
        )}
        {entries.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--cs-muted)]">
            {t("cs2.noFiles")}
          </p>
        ) : (
          <ul
            className="mt-4 divide-y divide-[var(--cs-border)] rounded-xl border border-[var(--cs-border)]"
            data-testid="cs-wiz-files"
          >
            {entries.map((e) => (
              <li
                key={e.key}
                className="flex flex-wrap items-center gap-2 p-3 text-sm"
              >
                <KindIcon kind={e.kind} className="text-[var(--cs-accent)]" />
                <span className="min-w-0 flex-1">
                  <span
                    className="block truncate font-medium"
                    title={e.file.name}
                  >
                    {e.file.name}
                  </span>
                  <span className="text-xs text-[var(--cs-muted)]">
                    {(e.file.size / 1024 / 1024).toFixed(1)} MB
                  </span>
                </span>
                {e.error ? (
                  <span className="text-xs text-red-700 dark:text-red-300">
                    {e.error}
                  </span>
                ) : e.state === "uploading" ? (
                  <span className="text-xs text-[var(--cs-muted)] tabular-nums">
                    {e.pct}%
                  </span>
                ) : e.state === "done" ? (
                  <CheckCircle2
                    className="size-4 text-emerald-600"
                    aria-label={t("cs.wiz.done")}
                  />
                ) : main === e.key ? (
                  <span className="cs-chip cs-chip-on">
                    <Star className="size-3" aria-hidden /> {t("cs2.mainFile")}
                  </span>
                ) : (
                  <>
                    {learnable(e) && (
                      <button
                        type="button"
                        className="text-xs font-semibold text-[var(--cs-accent)] hover:underline"
                        onClick={() => setMain(e.key)}
                        disabled={busy}
                      >
                        {t("cs2.makeMain")}
                      </button>
                    )}
                    <NativeSelect
                      aria-label={t("cs.wiz.role")}
                      className="h-8 w-44 text-xs"
                      value={e.role}
                      disabled={busy}
                      onChange={(ev) =>
                        setEntries((es) =>
                          es.map((x) =>
                            x.key === e.key
                              ? { ...x, role: ev.target.value as AssetRole }
                              : x,
                          ),
                        )
                      }
                    >
                      {ASSET_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {t(k(`cs.role.${r}`))}
                        </option>
                      ))}
                    </NativeSelect>
                  </>
                )}
                {!busy && (
                  <button
                    type="button"
                    aria-label={t("cs.wiz.remove", { name: e.file.name })}
                    className="rounded-full p-1 text-[var(--cs-muted)] hover:bg-[var(--cs-soft)]"
                    onClick={() => {
                      setEntries((es) => es.filter((x) => x.key !== e.key));
                      if (main === e.key) setMain(null);
                    }}
                  >
                    <X className="size-4" />
                  </button>
                )}
                {e.state === "uploading" && (
                  <div
                    className="h-1 w-full overflow-hidden rounded-full bg-[var(--cs-soft)]"
                    role="progressbar"
                    aria-valuenow={e.pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className="h-full bg-[var(--cs-accent)] transition-[width]"
                      style={{ width: `${e.pct}%` }}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {valid.length > 1 && (
          <p className="mt-2 text-xs text-[var(--cs-muted)]">
            {t("cs2.packageHint")}
          </p>
        )}
      </section>

      <section
        aria-labelledby="cs-settings-title"
        className="cs-card p-5 sm:p-6"
        data-testid="cs-import-settings"
      >
        <h2
          id="cs-settings-title"
          className="cs-h2 mb-4 flex items-center gap-2 text-xl!"
        >
          <Settings2 className="size-5 text-[var(--cs-accent)]" aria-hidden />{" "}
          {t("cs2.settings")}
        </h2>

        <fieldset>
          <legend className="cs-label">
            {t("cs2.level")} <span className="text-[var(--cs-accent)]">*</span>
          </legend>
          <div
            className="mt-2 grid grid-cols-5 gap-2"
            role="radiogroup"
            aria-label={t("cs2.level")}
          >
            {JLPT_LEVELS.map((lv) => (
              <button
                key={lv}
                type="button"
                role="radio"
                aria-checked={level === lv}
                onClick={() => setLevel(lv)}
                className={cn("cs-level", level === lv && "cs-level-on")}
                data-testid={`cs-level-N${lv}`}
              >
                N{lv}
                {level === lv && (
                  <CheckCircle2 className="size-3.5" aria-hidden />
                )}
              </button>
            ))}
          </div>
          {touched && !level && (
            <p className="mt-1 text-xs text-red-700 dark:text-red-300">
              {t("cs2.levelRequired")}
            </p>
          )}
        </fieldset>

        <fieldset className="mt-5">
          <div className="flex items-center justify-between gap-2">
            <legend className="cs-label">
              {t("cs2.categories")}{" "}
              <span className="font-normal text-[var(--cs-muted)]">
                {t("cs2.optional")}
              </span>
            </legend>
            <div className="flex items-center gap-3 text-xs font-semibold">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  className="cs-check"
                  checked={allOn}
                  onChange={(e) => setCats(e.target.checked ? ALL : [])}
                  data-testid="cs-select-all"
                />
                {t("cs2.selectAll")}
              </label>
              <button
                type="button"
                className="text-[var(--cs-muted)] hover:underline"
                onClick={() => setCats([])}
              >
                {t("cs2.clearAll")}
              </button>
            </div>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5">
            {JLPT_CATEGORIES.map((c) => {
              const on = cats.includes(c.id);
              return (
                <label
                  key={c.id}
                  className={cn("cs-cat", on && "cs-cat-on")}
                  data-testid={`cs-cat-${c.id}`}
                >
                  <input
                    type="checkbox"
                    className="cs-check"
                    checked={on}
                    onChange={(e) =>
                      setCats((cs) =>
                        e.target.checked
                          ? ALL.filter((x) => x === c.id || cs.includes(x))
                          : cs.filter((x) => x !== c.id),
                      )
                    }
                  />
                  <span className="min-w-0">
                    <span
                      lang="ja"
                      className="block font-serif-jp text-sm font-bold text-[var(--cs-title)]"
                    >
                      {c.ja}
                    </span>
                    <span className="block text-[11px] text-[var(--cs-muted)]">
                      {t(k(`cs.category.${c.id}`)).replace(/\s*\(.*\)$/, "")}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--cs-muted)]">
            {t("cs2.categoryRule")}
          </p>
          <p
            className="mt-1 text-[11px] font-semibold text-[var(--cs-accent)]"
            data-testid="cs-cat-mode"
          >
            {cats.length
              ? t("cs2.categoryModeSelected", { n: cats.length })
              : t("cs2.categoryAuto")}
          </p>
        </fieldset>

        <div className="mt-5">
          <label htmlFor="cs-title" className="cs-label">
            {t("cs2.materialTitle")}{" "}
            <span className="text-[var(--cs-accent)]">*</span>
          </label>
          <Input
            id="cs-title"
            className="mt-1.5"
            maxLength={160}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t("cs2.titlePlaceholder")}
            aria-invalid={touched && !title.trim()}
          />
        </div>

        <div className="mt-4">
          <label
            htmlFor="cs-folder"
            className="cs-label flex items-center gap-1"
          >
            {t("cs2.targetFolder")}
          </label>
          <div className="relative mt-1.5">
            <Folder
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[var(--cs-muted)]"
              aria-hidden
            />
            <NativeSelect
              id="cs-folder"
              className="pl-9"
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
            >
              <option value="">{t("cs2.noFolder")}</option>
              {(folders ?? []).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.path || f.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <p className="mt-1 text-[11px] text-[var(--cs-muted)]">
            {t("cs2.folderRule")}
          </p>
        </div>

        <button
          type="button"
          className="mt-4 text-xs font-semibold text-[var(--cs-accent)] hover:underline"
          onClick={() => setMore((m) => !m)}
          aria-expanded={more}
        >
          {more ? t("cs2.lessDetails") : t("cs2.moreDetails")}
        </button>
        {more && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="cs-source" className="cs-label">
                {t("cs.field.source")}
              </label>
              <Input
                id="cs-source"
                className="mt-1.5"
                maxLength={255}
                value={extra.source}
                onChange={(e) => setExtra({ ...extra, source: e.target.value })}
                placeholder={t("cs2.sourcePlaceholder")}
              />
            </div>
            <div>
              <label htmlFor="cs-lang" className="cs-label">
                {t("cs.field.language")}
              </label>
              <NativeSelect
                id="cs-lang"
                className="mt-1.5"
                value={extra.language}
                onChange={(e) =>
                  setExtra({ ...extra, language: e.target.value })
                }
              >
                <option value="ja">日本語</option>
                <option value="id">Bahasa Indonesia</option>
                <option value="en">English</option>
              </NativeSelect>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="cs-desc" className="cs-label">
                {t("cs.field.description")}
              </label>
              <Textarea
                id="cs-desc"
                className="mt-1.5"
                rows={2}
                maxLength={4000}
                value={extra.description}
                onChange={(e) =>
                  setExtra({ ...extra, description: e.target.value })
                }
              />
            </div>
          </div>
        )}

        <div className="mt-5 space-y-2 rounded-xl border border-[var(--cs-border)] bg-[var(--cs-soft)]/40 p-3 text-xs">
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="cs-check mt-0.5"
              checked={rights}
              onChange={(e) => setRights(e.target.checked)}
              data-testid="cs-rights"
            />
            <span>{t("cs2.rights")}</span>
          </label>
        </div>

        <div className="mt-4">
          <ExtractionModeButtons
            config={config}
            hasDoc={hasDoc}
            consent={consent}
            onConsent={setConsent}
            disabled={storageOff}
            busy={busyMode}
            onStart={(m) => void start(m)}
          />
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            className="cs-ghost"
            onClick={reset}
            disabled={busy}
            data-testid="cs-reset"
          >
            <RotateCcw className="size-4" aria-hidden /> {t("cs2.reset")}
          </button>
        </div>
        <p
          className="mt-2 min-h-4 text-right text-xs text-[var(--cs-muted)]"
          aria-live="polite"
        >
          {notice}
        </p>
      </section>
    </div>
  );
}
