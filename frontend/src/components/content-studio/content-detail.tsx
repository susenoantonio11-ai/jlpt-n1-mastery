"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  CheckCircle2,
  CircleAlert,
  ExternalLink,
  Eye,
  Loader2,
  Paperclip,
  RefreshCw,
  Database,
  Save,
  Trash2,
  Undo2,
  XCircle,
} from "lucide-react";
import { VkOrnaments } from "@/components/cards/vk-dashboard";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError } from "@/lib/api";
import {
  ASSET_ROLES,
  CATEGORIES,
  JLPT_CATEGORIES,
  fileOptionSchema,
  studioDetailSchema,
  type AssetRole,
  type FileOption,
  type StudioDetail,
} from "@/lib/content-studio-schemas";
import { INTL_LOCALE, useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";
import { fmtDuration } from "@/lib/learning-material-schemas";
import { saveOutSchema } from "@/lib/question-bank-schemas";
import { cn } from "@/lib/utils";
import { ChoukaiCard } from "./choukai-card";
import { ExtractionRunner } from "./pipeline-tabs";
import { ProcessBox } from "./process-box";
import { CategoryCounts, StageBadge, TypeIcon } from "./studio-parts";

const k = (s: string) => s as I18nKey;
const ACTIVE = new Set(["queued", "extracting", "detecting", "structuring", "enriching", "transcribing", "segmenting"]);
type Meta = { title: string; description: string; category: string; level: string; language: string; source: string; cats: string[] };

function toMeta(d: StudioDetail): Meta {
  return {
    title: d.title,
    description: d.description ?? "",
    category: d.category_source === "admin" ? (d.category ?? "") : "",
    level: d.jlpt_level ? String(d.jlpt_level) : "",
    language: d.language ?? "",
    source: d.source_note ?? "",
    cats: [...d.target_categories],
  };
}

const fileHref = (source: "document" | "media", id: string) =>
  source === "document" ? `/api/v1/imports/documents/${id}/file` : `/api/media?id=${id}`;

/**
 * Detail konten: metadata, paket file dengan peran, proses (job nyata), review, dan publish gate.
 * Publish hanya aktif bila checklist wajib lolos. Worker tidak pernah menerbitkan otomatis.
 */
export function ContentDetail() {
  const { id } = useParams<{ id: string }>();
  const { t, locale } = useI18n();
  const [d, setD] = useState<StudioDetail | null>(null);
  const [err, setErr] = useState<{ status: number; message: string } | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [options, setOptions] = useState<FileOption[] | null>(null);
  const [pick, setPick] = useState<{ file: string; role: AssetRole }>({ file: "", role: "question_document" });

  const apply = useCallback((x: StudioDetail) => {
    setD(x);
    setMeta(toMeta(x));
  }, []);

  const load = useCallback(async () => {
    try {
      const x = await api(`/content-studio/items/${id}`, studioDetailSchema);
      setD(x);
      setMeta((m) => m ?? toMeta(x));
      setErr(null);
    } catch (e) {
      setErr({ status: e instanceof ApiError ? e.status : 0, message: e instanceof Error ? e.message : "error" });
    }
  }, [id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- memuat detail saat id berubah
    void load();
  }, [load]);

  // Selama ada job berjalan, baca ulang status dari backend secara berkala
  const running = (d?.jobs ?? []).some((j) => ACTIVE.has(j.status));
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load(), 6000);
    return () => clearInterval(timer);
  }, [running, load]);

  async function act(name: string, path: string, init: { method: string; body?: unknown }, okMsg: string) {
    setBusy(name);
    try {
      apply(await api(path, studioDetailSchema, init));
      toast.success(okMsg);
    } catch (e) {
      const checks = e instanceof ApiError ? (e.extra?.checks as string[] | undefined) : undefined;
      toast.error(checks?.length ? `${e instanceof Error ? e.message : ""} ${checks.join(" ")}` : e instanceof Error ? e.message : t("cs.actionError"));
    } finally {
      setBusy(null);
    }
  }

  // Save ke Question Bank: syarat = isi ada, proses selesai, review selesai (subset publish gate)
  async function saveToBank() {
    setBusy("save-qb");
    try {
      await api(`/content-studio/items/${id}/save`, saveOutSchema, { method: "POST" });
      toast.success(t("csq.saved"));
      await load();
    } catch (e) {
      const checks = e instanceof ApiError ? (e.extra?.checks as string[] | undefined) : undefined;
      toast.error(checks?.length ? checks.join(" ") : e instanceof Error ? e.message : t("cs.actionError"));
    } finally {
      setBusy(null);
    }
  }

  async function loadOptions() {
    try {
      setOptions(await api(`/content-studio/items/${id}/file-options`, fileOptionSchema.array()));
    } catch {
      setOptions([]);
    }
  }

  if (err) {
    return (
      <div className="manabi-studio">
        <div role="alert" className="cs-empty mt-10">
          <AlertTriangle className="mx-auto mb-2 size-6 text-[var(--cs-accent)]" aria-hidden />
          <p className="font-semibold">{err.status === 404 ? t("cs.notFound") : t("cs.loadError")}</p>
          <Link href="/resources/content-studio" className="cs-ghost mx-auto mt-4">
            <ArrowLeft className="size-4" aria-hidden /> {t("cs.back")}
          </Link>
        </div>
      </div>
    );
  }
  if (!d || !meta) {
    return (
      <div className="manabi-studio space-y-4" aria-busy>
        <Skeleton className="h-20 rounded-2xl" />
        <Skeleton className="h-72 rounded-2xl" />
      </div>
    );
  }

  const dateFmt = new Intl.DateTimeFormat(INTL_LOCALE[locale], { dateStyle: "medium", timeStyle: "short" });
  const dirty = JSON.stringify(meta) !== JSON.stringify(toMeta(d));
  const saveBlocking = d.checklist.filter((c) => ["content", "processing", "review", "choukai"].includes(c.id) && !c.ok);
  const saveReady = saveBlocking.length === 0;
  const retryable = d.jobs.some((j) => j.retryable);

  return (
    <div className="manabi-glass manabi-studio relative pt-4" data-testid="content-detail">
      <SceneBackdrop theme="fuji-koi" />
      <VkOrnaments />
      <Link href="/resources/content-studio" className="mb-4 inline-flex items-center gap-1 text-sm font-semibold text-[var(--cs-accent)] hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> {t("cs.back")}
      </Link>

      <header className="cs-card mb-5 flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span className="cs-icon size-12!">
            <TypeIcon item={d} className="size-5" />
          </span>
          <div className="min-w-0">
            <h1 className="cs-title truncate text-2xl! sm:text-3xl!" title={d.title}>
              {d.title}
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--cs-muted)]">
              <StageBadge stage={d.stage} />
              <span>{d.jlpt_level ? `N${d.jlpt_level}` : t("cs.unassigned")}</span>
              {d.category && <span>· {t(k(`cs.category.${d.category}`))}</span>}
              <span>· {d.is_package ? t("cs.typePackage", { n: d.package_count + 1 }) : t(k(`cs.type.${d.file_type}`))}</span>
              {d.question_count > 0 && <span>· {t("cs.questions", { n: d.gradable_count, total: d.question_count })}</span>}
              {d.published_at && (
                <span>
                  · {t("cs.publishedOn", { date: dateFmt.format(new Date(d.published_at)), by: d.published_by_name ?? "admin" })}
                </span>
              )}
            </p>
            {d.stage_reason && <p className="mt-1 text-xs text-[var(--cs-accent)]">{d.stage_reason}</p>}
            <div className="mt-2">
              <CategoryCounts counts={d.category_counts} targets={d.target_categories} />
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {d.views.length > 0 && (
            <Link href={`/practice/materials/${d.id}`} className="cs-ghost">
              <Eye className="size-4" aria-hidden /> {t("cs.preview")}
            </Link>
          )}
          {retryable && (
            <button type="button" className="cs-ghost" disabled={!!busy} onClick={() => void act("retry", `/content-studio/items/${d.id}/retry`, { method: "POST" }, t("cs.retried"))}>
              <RefreshCw className="size-4" aria-hidden /> {t("cs.retryJobs")}
            </button>
          )}
          {d.publish_status === "archived" ? (
            <button type="button" className="cs-ghost" disabled={!!busy} onClick={() => void act("restore", `/content-studio/items/${d.id}/restore`, { method: "POST" }, t("cs.restored"))}>
              <Undo2 className="size-4" aria-hidden /> {t("cs.restore")}
            </button>
          ) : (
            <button
              type="button"
              className="cs-ghost"
              disabled={!!busy}
              onClick={() => window.confirm(t("cs.archiveConfirm")) && void act("archive", `/content-studio/items/${d.id}/archive`, { method: "POST" }, t("cs.archived"))}
            >
              <Archive className="size-4" aria-hidden /> {t("cs.archive")}
            </button>
          )}
          {d.publish_status === "published" ? (
            <button
              type="button"
              className="cs-ghost"
              disabled={!!busy}
              data-testid="cs-unpublish"
              onClick={() => window.confirm(t("cs.unpublishConfirm")) && void act("unpublish", `/content-studio/items/${d.id}/unpublish`, { method: "POST" }, t("cs.unpublished"))}
            >
              <XCircle className="size-4" aria-hidden /> {t("cs.unpublish")}
            </button>
          ) : (
            d.publish_status !== "archived" &&
            (d.question_bank_id ? (
              <Link href="/resources/question-bank" className="cs-primary" data-testid="cs-open-qb">
                <Database className="size-4" aria-hidden /> {t("csq.openQB")}
              </Link>
            ) : (
              <button
                type="button"
                className="cs-primary"
                disabled={!saveReady || !!busy || dirty}
                title={dirty ? t("cs.saveFirst") : saveBlocking.length ? saveBlocking.map((c) => c.message).join(" ") : undefined}
                data-testid="cs-save-qb"
                onClick={() => window.confirm(t("csq.saveConfirm", { title: d.title })) && void saveToBank()}
              >
                {busy === "save-qb" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
                {t("csq.save")}
              </button>
            ))
          )}
        </div>
      </header>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <div className="space-y-5">
          <section aria-labelledby="cs-meta" className="cs-card p-5">
            <h2 id="cs-meta" className="cs-h2 mb-4">
              {t("cs.metadata")}
            </h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Label htmlFor="m-title">{t("cs.field.title")}</Label>
                <Input id="m-title" maxLength={160} value={meta.title} onChange={(e) => setMeta({ ...meta, title: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="m-cat">{t("cs.field.category")}</Label>
                <NativeSelect id="m-cat" value={meta.category} onChange={(e) => setMeta({ ...meta, category: e.target.value })}>
                  <option value="">
                    {t("cs.field.categoryAuto")}
                    {d.category_source === "detected" && d.category ? ` (${t(k(`cs.category.${d.category}`))})` : ""}
                  </option>
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {t(k(`cs.category.${c}`))}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div>
                <Label htmlFor="m-level">
                  {t("cs.field.level")} <span className="text-[var(--cs-accent)]">*</span>
                </Label>
                <NativeSelect id="m-level" value={meta.level} onChange={(e) => setMeta({ ...meta, level: e.target.value })}>
                  <option value="">{t("cs.unassigned")}</option>
                  {[5, 4, 3, 2, 1].map((l) => (
                    <option key={l} value={l}>
                      N{l}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div>
                <Label htmlFor="m-lang">{t("cs.field.language")}</Label>
                <NativeSelect id="m-lang" value={meta.language} onChange={(e) => setMeta({ ...meta, language: e.target.value })}>
                  <option value="">–</option>
                  <option value="ja">日本語</option>
                  <option value="id">Bahasa Indonesia</option>
                  <option value="en">English</option>
                </NativeSelect>
              </div>
              <div>
                <Label htmlFor="m-src">{t("cs.field.source")}</Label>
                <Input id="m-src" maxLength={255} value={meta.source} onChange={(e) => setMeta({ ...meta, source: e.target.value })} placeholder={t("cs.field.sourcePlaceholder")} />
              </div>
              <fieldset className="sm:col-span-2">
                <legend className="text-sm font-medium">
                  {t("cs2.categories")} <span className="font-normal text-[var(--cs-muted)]">{t("cs2.optional")}</span>
                </legend>
                <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-5">
                  {JLPT_CATEGORIES.map((c) => {
                    const on = meta.cats.includes(c.id);
                    const n = d.category_counts[c.id] ?? 0;
                    return (
                      <label key={c.id} className={cn("cs-cat", on && "cs-cat-on")}>
                        <input
                          type="checkbox"
                          className="cs-check"
                          checked={on}
                          onChange={(e) =>
                            setMeta({
                              ...meta,
                              cats: e.target.checked
                                ? JLPT_CATEGORIES.map((x) => x.id).filter((x) => x === c.id || meta.cats.includes(x))
                                : meta.cats.filter((x) => x !== c.id),
                            })
                          }
                        />
                        <span className="min-w-0">
                          <span lang="ja" className="font-serif-jp block text-sm font-bold">
                            {c.ja} <span className="font-sans text-xs font-semibold text-[var(--cs-muted)] tabular-nums">{n}</span>
                          </span>
                          <span className="block text-[11px] text-[var(--cs-muted)]">{t(k(`cs.category.${c.id}`)).replace(/\s*\(.*\)$/, "")}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
                <p className="mt-1 text-[11px] text-[var(--cs-muted)]">{t("cs2.categoryRule")}</p>
                <p className="mt-1 text-[11px] font-semibold text-[var(--cs-accent)]" data-testid="cs-cat-mode">
                  {meta.cats.length ? t("cs2.categoryModeSelected", { n: meta.cats.length }) : t("cs2.categoryAuto")}
                </p>
              </fieldset>
              <div className="sm:col-span-2">
                <Label htmlFor="m-desc">{t("cs.field.description")}</Label>
                <Textarea id="m-desc" rows={3} maxLength={4000} value={meta.description} onChange={(e) => setMeta({ ...meta, description: e.target.value })} />
              </div>
            </div>
            <div className="mt-4 flex items-center justify-between gap-2">
              <p className="text-xs text-[var(--cs-muted)]">{t("cs.wiz.levelRule")}</p>
              <button
                type="button"
                className="cs-primary"
                disabled={!dirty || !meta.title.trim() || !!busy}
                data-testid="cs-save"
                onClick={() =>
                  (d.publish_status !== "published" ||
                    meta.level === String(d.jlpt_level ?? "") ||
                    window.confirm(t("cs2.levelChangeConfirm", { from: d.jlpt_level ?? "-", to: meta.level || "-" }))) &&
                  void act(
                    "save",
                    `/content-studio/items/${d.id}`,
                    {
                      method: "PATCH",
                      body: {
                        title: meta.title,
                        description: meta.description || null,
                        category: meta.category || null,
                        jlpt_level: meta.level ? Number(meta.level) : null,
                        language: meta.language || null,
                        source_note: meta.source || null,
                        target_categories: meta.cats,
                      },
                    },
                    t("cs.saved"),
                  )
                }
              >
                <Save className="size-4" aria-hidden /> {t("cs.save")}
              </button>
            </div>
          </section>

          <section aria-labelledby="cs-files" className="cs-card p-5">
            <h2 id="cs-files" className="cs-h2 mb-1">
              {t("cs.files")}
            </h2>
            <p className="mb-4 text-xs text-[var(--cs-muted)]">{t("cs.filesHint")}</p>
            <ul className="divide-y rounded-xl border border-[var(--cs-border)]" data-testid="cs-files">
              {d.files.map((f) => (
                <li key={`${f.source}-${f.file_id}`} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                  <span className="cs-icon">
                    <TypeIcon item={{ file_type: f.file_type, is_package: false }} className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium" title={f.title}>
                      {f.title}
                    </span>
                    <span className="text-xs text-[var(--cs-muted)]">
                      {[
                        f.role === "primary" ? t("cs.role.primary") : t(k(`cs.role.${f.role}`)),
                        f.page_count ? t("cs.pages", { n: f.page_count }) : null,
                        f.duration_seconds ? fmtDuration(f.duration_seconds) : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  <a href={fileHref(f.source, f.file_id)} target="_blank" rel="noopener noreferrer" className="cs-ghost h-8! px-3! text-xs">
                    <ExternalLink className="size-3.5" aria-hidden /> {t("cs.openFile")}
                  </a>
                  {f.link_id && (
                    <button
                      type="button"
                      aria-label={t("cs.detach", { name: f.title })}
                      className="rounded-full p-1.5 text-[var(--cs-muted)] hover:bg-[var(--cs-soft)]"
                      disabled={!!busy}
                      onClick={() => void act("detach", `/content-studio/items/${d.id}/files/${f.link_id}`, { method: "DELETE" }, t("cs.detached"))}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <div className="mt-4 rounded-xl border border-dashed border-[var(--cs-border)] p-3">
              {options === null ? (
                <button type="button" className="cs-ghost" onClick={() => void loadOptions()} data-testid="cs-add-file">
                  <Paperclip className="size-4" aria-hidden /> {t("cs.addFile")}
                </button>
              ) : options.length === 0 ? (
                <p className="text-xs text-[var(--cs-muted)]">{t("cs.noOptions")}</p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_12rem_auto]">
                  <NativeSelect aria-label={t("cs.addFile")} value={pick.file} onChange={(e) => setPick({ ...pick, file: e.target.value })}>
                    <option value="">{t("cs.chooseFile")}</option>
                    {options.map((o) => (
                      <option key={`${o.source}:${o.file_id}`} value={`${o.source}:${o.file_id}`}>
                        {o.title} ({t(k(`cs.type.${o.file_type}`))})
                      </option>
                    ))}
                  </NativeSelect>
                  <NativeSelect aria-label={t("cs.wiz.role")} value={pick.role} onChange={(e) => setPick({ ...pick, role: e.target.value as AssetRole })}>
                    {ASSET_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {t(k(`cs.role.${r}`))}
                      </option>
                    ))}
                  </NativeSelect>
                  <button
                    type="button"
                    className="cs-primary"
                    disabled={!pick.file || !!busy}
                    onClick={() => {
                      const [source, fileId] = pick.file.split(":");
                      void act("attach", `/content-studio/items/${d.id}/files`, { method: "POST", body: { source, file_id: fileId, role: pick.role } }, t("cs.attached")).then(() => {
                        setOptions(null);
                        setPick({ file: "", role: pick.role });
                      });
                    }}
                  >
                    {t("cs.attach")}
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>

        <div className="space-y-5">
          <section aria-labelledby="cs-gate" className="cs-card p-5" data-testid="cs-gate">
            <h2 id="cs-gate" className="cs-h2 mb-1">
              {t("cs.gate")}
            </h2>
            <p className="mb-3 text-xs text-[var(--cs-muted)]">{t("cs.gateHint")}</p>
            <ul className="space-y-2">
              {d.checklist.map((c) => (
                <li key={c.id} className="flex items-start gap-2 text-sm">
                  {c.ok ? (
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-label={t("cs.ok")} />
                  ) : c.blocking ? (
                    <XCircle className="mt-0.5 size-4 shrink-0 text-red-600" aria-label={t("cs.blocking")} />
                  ) : (
                    <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" aria-label={t("cs.warning")} />
                  )}
                  <span className={cn(!c.ok && c.blocking && "font-semibold")}>{c.message}</span>
                </li>
              ))}
            </ul>
          </section>

          <ChoukaiCard d={d} onDone={apply} />

          <section aria-labelledby="cs-jobs" className="cs-card p-5">
            <h2 id="cs-jobs" className="cs-h2 mb-3">
              {t("cs.processing")}
            </h2>
            {d.jobs.length === 0 ? (
              <ProcessBox item={d} onDone={apply} />
            ) : (
              <ul className="space-y-3">
                {d.jobs.map((j) => (
                  <li key={j.id} className="rounded-xl border border-[var(--cs-border)] p-3 text-sm" data-testid="cs-job">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">{t(k(`cs.job.${j.kind}`))}</span>
                      <span className="text-xs text-[var(--cs-muted)]">{t(k(`cs.jobStatus.${j.status}`))}</span>
                    </div>
                    <p className="truncate text-xs text-[var(--cs-muted)]" title={j.file_title}>
                      {j.file_title}
                      {j.stage_message ? ` · ${j.stage_message}` : ""}
                    </p>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--cs-soft)]" role="progressbar" aria-valuenow={j.progress} aria-valuemin={0} aria-valuemax={100} aria-label={t(k(`cs.job.${j.kind}`))}>
                      <div className={cn("h-full", j.status === "failed" ? "bg-red-500" : "bg-[var(--cs-accent)]")} style={{ width: `${j.progress}%` }} />
                    </div>
                    {j.error && <p className="mt-2 text-xs text-red-700 dark:text-red-300">{j.error}</p>}
                    {j.kind === "extraction" && ACTIVE.has(j.status) && (
                      <div className="mt-2">
                        <ExtractionRunner jobId={j.id} onDone={() => void load()} />
                      </div>
                    )}
                    <div className="mt-2 flex flex-wrap gap-2">
                      {j.kind === "extraction" && (
                        <Link href={`/import/jobs/${j.id}`} className="cs-ghost h-8! px-3! text-xs">
                          {j.pending_review ? t("cs.reviewQuestions", { n: j.pending_review }) : t("cs.openJob")}
                        </Link>
                      )}
                      {j.kind === "transcription" && (
                        <Link href="/resources/content-studio/files" className="cs-ghost h-8! px-3! text-xs">
                          {t("cs.reviewTranscript")}
                        </Link>
                      )}
                      {ACTIVE.has(j.status) && <Loader2 className="size-4 animate-spin text-[var(--cs-muted)]" aria-hidden />}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
