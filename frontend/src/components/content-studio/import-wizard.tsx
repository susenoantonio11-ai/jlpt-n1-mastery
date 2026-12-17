"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, FileText, Film, Headphones, ImageIcon, Loader2, Upload, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useUploadMode } from "@/components/media/media-picker";
import { api } from "@/lib/api";
import { ASSET_ROLES, CATEGORIES, studioDetailSchema, type AssetRole } from "@/lib/content-studio-schemas";
import { uploadDocument } from "@/lib/document-upload";
import { useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";
import { uploadMedia } from "@/lib/media-schemas";
import { AUDIO_EXTS, extOf, IMAGE_EXTS, IMAGE_MAX_MB, MAX_UPLOAD_MB, MEDIA_MAX_MB, VIDEO_EXTS, VIDEO_MAX_MB } from "@/lib/upload-types";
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
  fileId?: string;
};

function kindOf(name: string): Kind | null {
  const ext = extOf(name);
  if (DOC_EXTS.includes(ext)) return "document";
  if (AUDIO_EXTS.includes(ext)) return "audio";
  if (VIDEO_EXTS.includes(ext)) return "video";
  if (IMAGE_EXTS.includes(ext)) return "image";
  return null;
}

const LIMIT_MB: Record<Kind, number> = { document: MAX_UPLOAD_MB, audio: MEDIA_MAX_MB, video: VIDEO_MAX_MB, image: IMAGE_MAX_MB };
const learnable = (e: Entry) => e.kind === "document" || e.kind === "audio" || e.kind === "video";

function defaultRole(kind: Kind | null, mainKind: Kind | null): AssetRole {
  if (kind === "audio") return "primary_audio";
  if (kind === "video") return "video_source";
  if (kind === "image") return "reference";
  return mainKind === "document" ? "answer_key" : "question_document";
}

/**
 * Import wizard Content Studio: pilih file -> paket & peran -> metadata -> upload ke object storage -> draft.
 * File diupload lewat jalur yang sudah ada (presigned POST ke S3 lalu registrasi backend). Hasilnya selalu DRAFT:
 * diproses, ditinjau, lalu diterbitkan admin di halaman detail.
 */
export function ImportWizard({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const upload = useUploadMode();
  const inputRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [main, setMain] = useState<string | null>(null);
  const [meta, setMeta] = useState({ title: "", category: "", level: "", language: "ja", description: "", source: "" });
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);

  function reset() {
    setStep(1);
    setEntries([]);
    setMain(null);
    setMeta({ title: "", category: "", level: "", language: "ja", description: "", source: "" });
    setBusy(false);
  }

  function add(files: File[]) {
    const next = [...entries];
    for (const f of files) {
      const kind = kindOf(f.name);
      const error = !kind
        ? t("cs.wiz.unsupported")
        : f.size > LIMIT_MB[kind] * 1024 * 1024
          ? t("cs.wiz.tooLarge", { mb: LIMIT_MB[kind] })
          : null;
      next.push({ key: `${Date.now()}-${f.name}-${next.length}`, file: f, kind, error, role: "reference", pct: 0, state: "idle" });
    }
    const mainEntry =
      next.find((e) => e.key === main && !e.error) ??
      next.find((e) => !e.error && (e.kind === "audio" || e.kind === "video")) ??
      next.find((e) => !e.error && e.kind === "document");
    const mk = mainEntry?.kind ?? null;
    setMain(mainEntry?.key ?? null);
    if (mainEntry && !meta.title) setMeta((m) => ({ ...m, title: mainEntry.file.name.replace(/\.[^.]+$/, "").slice(0, 160) }));
    const fresh = new Set(next.slice(entries.length).map((e) => e.key));
    setEntries(next.map((e) => (fresh.has(e.key) ? { ...e, role: defaultRole(e.kind, mk) } : e)));
  }

  const valid = entries.filter((e) => !e.error);
  const mainEntry = valid.find((e) => e.key === main) ?? null;
  const canNext = Boolean(mainEntry && learnable(mainEntry) && upload && upload.mode !== "unavailable");

  async function run() {
    if (!mainEntry || !upload || upload.mode === "unavailable") return;
    const mode = upload.mode;
    setBusy(true);
    setStep(3);
    const patch = (key: string, p: Partial<Entry>) => setEntries((es) => es.map((e) => (e.key === key ? { ...e, ...p } : e)));
    // Sumber utama diupload pertama, lalu file paket
    const order = [mainEntry, ...valid.filter((e) => e.key !== mainEntry.key)];
    const ids: Record<string, string> = {};
    for (const e of order) {
      patch(e.key, { state: "uploading", pct: 0 });
      try {
        if (e.kind === "document") {
          const doc = await uploadDocument(e.file, upload.mode, upload.userId ?? null, "", (pct) => patch(e.key, { pct }));
          ids[e.key] = doc.id;
        } else {
          const a = await uploadMedia(e.file, { folderId: null, mode, userId: upload.userId, onPct: (pct) => patch(e.key, { pct }) });
          ids[e.key] = a.id;
        }
        patch(e.key, { state: "done", pct: 100, fileId: ids[e.key] });
      } catch (err) {
        patch(e.key, { state: "failed", error: err instanceof Error ? err.message : t("cs.wiz.uploadFailed") });
        if (e.key === mainEntry.key) {
          setBusy(false);
          toast.error(t("cs.wiz.mainFailed"));
          return;
        }
      }
    }
    try {
      const src = mainEntry.kind === "document" ? "document" : "media";
      let item = await api(`/content-studio/by-file/${src}/${ids[mainEntry.key]}`, studioDetailSchema);
      item = await api(`/content-studio/items/${item.id}`, studioDetailSchema, {
        method: "PATCH",
        body: {
          title: meta.title || null,
          description: meta.description || null,
          category: meta.category || null,
          jlpt_level: meta.level ? Number(meta.level) : null,
          language: meta.language || null,
          source_note: meta.source || null,
        },
      });
      for (const e of order.slice(1)) {
        if (!ids[e.key]) continue;
        await api(`/content-studio/items/${item.id}/files`, studioDetailSchema, {
          method: "POST",
          body: { source: e.kind === "document" ? "document" : "media", file_id: ids[e.key], role: e.role },
        });
      }
      toast.success(t("cs.wiz.created"));
      onDone();
      onOpenChange(false);
      reset();
      router.push(`/resources/content-studio/${item.id}`);
    } catch (err) {
      setBusy(false);
      toast.error(err instanceof Error ? err.message : t("cs.wiz.uploadFailed"));
    }
  }

  const Icon = ({ kind }: { kind: Kind | null }) => {
    const C = kind === "audio" ? Headphones : kind === "video" ? Film : kind === "image" ? ImageIcon : FileText;
    return <C className="size-4 shrink-0 text-[#a94b3f]" aria-hidden />;
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (busy) return;
        onOpenChange(o);
        if (!o) reset();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" data-testid="cs-wizard">
        <DialogHeader>
          <DialogTitle>{t("cs.wiz.title")}</DialogTitle>
          <DialogDescription>{t(k(`cs.wiz.step${step}`))}</DialogDescription>
        </DialogHeader>
        <ol className="mb-1 flex gap-2 text-xs" aria-label={t("cs.wiz.steps")}>
          {[1, 2, 3].map((n) => (
            <li
              key={n}
              aria-current={step === n ? "step" : undefined}
              className={cn(
                "flex-1 rounded-full border px-3 py-1 text-center font-semibold",
                step === n ? "border-[#a94b3f] bg-[#f7e6e1] text-[#8f3a30]" : "border-[#ead8cf] text-[#8a7a70]",
              )}
            >
              {n}. {t(k(`cs.wiz.stepName${n}`))}
            </li>
          ))}
        </ol>

        {step === 1 && (
          <div className="space-y-3">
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
              className={cn(
                "flex w-full flex-col items-center gap-2 rounded-2xl border-2 border-dashed p-6 text-sm transition",
                drag ? "border-[#a94b3f] bg-[#f7e6e1]" : "border-[#e2cfc4] bg-[#fffaf4] hover:bg-white dark:bg-white/5",
              )}
            >
              <Upload className="size-6 text-[#a94b3f]" aria-hidden />
              <span className="font-semibold">{t("cs.wiz.drop")}</span>
              <span className="text-xs text-[#8a7a70]">{t("cs.wiz.accepted", { doc: MAX_UPLOAD_MB, audio: MEDIA_MAX_MB, video: VIDEO_MAX_MB })}</span>
            </button>
            <input
              ref={inputRef}
              type="file"
              multiple
              hidden
              data-testid="cs-file-input"
              accept={[...DOC_EXTS, ...AUDIO_EXTS, ...VIDEO_EXTS, ...IMAGE_EXTS].map((e) => `.${e}`).join(",")}
              onChange={(e) => {
                add(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
            {upload?.mode === "unavailable" && <p className="text-destructive text-sm">{t("cs.wiz.storageOff")}</p>}
            {entries.length > 0 && (
              <ul className="divide-y rounded-2xl border" data-testid="cs-wiz-files">
                {entries.map((e) => (
                  <li key={e.key} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                    <Icon kind={e.kind} />
                    <span className="min-w-0 flex-1 truncate font-medium" title={e.file.name}>
                      {e.file.name}
                    </span>
                    {e.error ? (
                      <span className="text-destructive text-xs">{e.error}</span>
                    ) : (
                      <>
                        <label className="flex items-center gap-1 text-xs">
                          <input
                            type="radio"
                            name="cs-main"
                            checked={main === e.key}
                            disabled={!learnable(e)}
                            onChange={() => setMain(e.key)}
                          />
                          {t("cs.wiz.main")}
                        </label>
                        {main !== e.key && (
                          <NativeSelect
                            aria-label={t("cs.wiz.role")}
                            className="w-44"
                            value={e.role}
                            onChange={(ev) =>
                              setEntries((es) => es.map((x) => (x.key === e.key ? { ...x, role: ev.target.value as AssetRole } : x)))
                            }
                          >
                            {ASSET_ROLES.map((r) => (
                              <option key={r} value={r}>
                                {t(k(`cs.role.${r}`))}
                              </option>
                            ))}
                          </NativeSelect>
                        )}
                      </>
                    )}
                    <button
                      type="button"
                      aria-label={t("cs.wiz.remove", { name: e.file.name })}
                      className="rounded-full p-1 text-[#8a7a70] hover:bg-[#f7e6e1]"
                      onClick={() => setEntries((es) => es.filter((x) => x.key !== e.key))}
                    >
                      <X className="size-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {valid.length > 1 && <p className="text-xs text-[#8a7a70]">{t("cs.wiz.packageHint")}</p>}
          </div>
        )}

        {step === 2 && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Label htmlFor="cs-title">{t("cs.field.title")}</Label>
              <Input id="cs-title" maxLength={160} value={meta.title} onChange={(e) => setMeta({ ...meta, title: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="cs-cat">{t("cs.field.category")}</Label>
              <NativeSelect id="cs-cat" value={meta.category} onChange={(e) => setMeta({ ...meta, category: e.target.value })}>
                <option value="">{t("cs.field.categoryAuto")}</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {t(k(`cs.category.${c}`))}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div>
              <Label htmlFor="cs-level">{t("cs.field.level")}</Label>
              <NativeSelect id="cs-level" value={meta.level} onChange={(e) => setMeta({ ...meta, level: e.target.value })}>
                <option value="">{t("cs.unassigned")}</option>
                {[1, 2, 3, 4, 5].map((l) => (
                  <option key={l} value={l}>
                    N{l}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div>
              <Label htmlFor="cs-lang">{t("cs.field.language")}</Label>
              <NativeSelect id="cs-lang" value={meta.language} onChange={(e) => setMeta({ ...meta, language: e.target.value })}>
                <option value="ja">日本語</option>
                <option value="id">Bahasa Indonesia</option>
                <option value="en">English</option>
              </NativeSelect>
            </div>
            <div>
              <Label htmlFor="cs-source">{t("cs.field.source")}</Label>
              <Input id="cs-source" maxLength={255} value={meta.source} onChange={(e) => setMeta({ ...meta, source: e.target.value })} placeholder={t("cs.field.sourcePlaceholder")} />
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="cs-desc">{t("cs.field.description")}</Label>
              <Textarea id="cs-desc" rows={3} maxLength={4000} value={meta.description} onChange={(e) => setMeta({ ...meta, description: e.target.value })} />
            </div>
            <p className="text-xs text-[#8a7a70] sm:col-span-2">{t("cs.wiz.levelRule")}</p>
          </div>
        )}

        {step === 3 && (
          <ul className="space-y-2" aria-live="polite">
            {valid.map((e) => (
              <li key={e.key} className="rounded-xl border p-3 text-sm">
                <div className="flex items-center gap-2">
                  <Icon kind={e.kind} />
                  <span className="min-w-0 flex-1 truncate">{e.file.name}</span>
                  {e.state === "done" ? (
                    <CheckCircle2 className="size-4 text-emerald-600" aria-label={t("cs.wiz.done")} />
                  ) : e.state === "failed" ? (
                    <span className="text-destructive text-xs">{e.error}</span>
                  ) : (
                    <span className="text-xs text-[#8a7a70]">{e.pct}%</span>
                  )}
                </div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#f1e2dc]" role="progressbar" aria-valuenow={e.pct} aria-valuemin={0} aria-valuemax={100}>
                  <div className="h-full bg-[#a94b3f] transition-[width]" style={{ width: `${e.pct}%` }} />
                </div>
              </li>
            ))}
          </ul>
        )}

        <DialogFooter>
          {step === 1 && (
            <button type="button" className="cs-primary" disabled={!canNext} onClick={() => setStep(2)} data-testid="cs-wiz-next">
              {t("cs.wiz.next")}
            </button>
          )}
          {step === 2 && (
            <>
              <button type="button" className="cs-ghost" onClick={() => setStep(1)}>
                {t("cs.wiz.back")}
              </button>
              <button type="button" className="cs-primary" disabled={!meta.title.trim()} onClick={() => void run()} data-testid="cs-wiz-upload">
                <Upload className="size-4" aria-hidden /> {t("cs.wiz.upload", { n: valid.length })}
              </button>
            </>
          )}
          {step === 3 && busy && (
            <span className="flex items-center gap-2 text-sm text-[#8a7a70]">
              <Loader2 className="size-4 animate-spin" aria-hidden /> {t("cs.wiz.uploading")}
            </span>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
