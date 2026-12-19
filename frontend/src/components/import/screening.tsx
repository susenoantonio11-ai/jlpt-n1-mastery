"use client";

import Link from "next/link";
import { Fragment, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Headphones,
  Link2,
  Loader2,
  RefreshCw,
  ScanLine,
  Unlink,
} from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { api } from "@/lib/api";
import {
  candidateSchema,
  jobSchema,
  SCREEN_GROUPS,
  type Candidate,
  type CandidateData,
  type ImportJob,
  type PackageAudio,
  type ScreenGroup,
} from "@/lib/import-schemas";
import { useI18n, type AuthKey } from "@/lib/i18n/auth-i18n";
import { OcrPageReview } from "./ocr-page-review";

const PAGE_TONE: Record<string, string> = {
  extracted:
    "bg-emerald-500/15 text-emerald-800 border-emerald-500/40 dark:text-emerald-300",
  blank_or_noncontent: "bg-muted text-muted-foreground border-border",
  failed: "bg-red-500/15 text-red-800 border-red-500/50 dark:text-red-300",
  skipped:
    "bg-amber-500/15 text-amber-800 border-amber-500/50 dark:text-amber-300",
  not_processed:
    "bg-red-500/10 text-red-800 border-red-500/40 dark:text-red-300",
  queued: "bg-sky-500/10 text-sky-800 border-sky-500/40 dark:text-sky-300",
  needs_review:
    "bg-orange-500/15 text-orange-800 border-orange-500/50 dark:text-orange-300",
};

/** Flag yang belum diselesaikan admin (resolved) dan bukan sekadar informasi. */
export function openFlags(c: Candidate) {
  const sc = c.screening;
  if (!sc) return [];
  const resolved = new Set(sc.resolved ?? []);
  return sc.flags.filter((f) => !resolved.has(f.code));
}

export function needsReview(c: Candidate) {
  return openFlags(c).some((f) => f.severity === "review");
}

export function groupOf(c: Candidate): ScreenGroup | "unclassified" {
  const g = c.screening?.group;
  return g && (SCREEN_GROUPS as readonly string[]).includes(g)
    ? (g as ScreenGroup)
    : "unclassified";
}

/** Teks bermarkup <u>…</u> (garis bawah dari halaman sumber) dirender bergaris bawah, bukan sebagai tag. */
export function UnderlinedText({ text }: { text: string }) {
  const { t } = useI18n();
  const parts = useMemo(() => text.split(/(<u>[\s\S]*?<\/u>)/g), [text]);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("<u>") ? (
          <u
            key={i}
            className="decoration-primary decoration-2 underline-offset-4"
            title={t("scr.underlineMarked")}
          >
            {p.slice(3, -4)}
          </u>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </>
  );
}

function fmtMs(ms: number) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}.${String(Math.floor((ms % 1000) / 100))}`;
}

/** Ringkasan screening: manifest semua halaman, section yang ditemukan, aksi baca ulang / acknowledge. */
export function ScreeningPanel({
  job,
  onJob,
}: {
  job: ImportJob;
  onJob: (j: ImportJob) => void;
}) {
  const { t } = useI18n();
  const man = job.page_manifest;
  const sc = job.screening;
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [reviewPage, setReviewPage] = useState<number | null>(null);
  if (!man) return null;
  const hasScans = job.units.some((u) => u.kind === "scan");
  const failed = man.pages.filter((p) =>
    ["failed", "skipped"].includes(p.status),
  );

  async function call(
    kind: string,
    path: string,
    body?: unknown,
    okMsg?: AuthKey,
  ) {
    setBusy(kind);
    try {
      onJob(
        await api(`/imports/jobs/${job.id}/${path}`, jobSchema, {
          method: "POST",
          body,
        }),
      );
      if (okMsg) toast.success(t(okMsg));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="mb-4" data-testid="screening-panel">
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-medium">{t("scr.title")}</h2>
            <p className="text-muted-foreground text-xs">{t("scr.subtitle")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {sc && (
              <Button
                size="sm"
                variant="outline"
                disabled={!!busy}
                onClick={() =>
                  void call(
                    "rescreen",
                    "rescreen",
                    undefined,
                    "scr.rescreenDone",
                  )
                }
              >
                {busy === "rescreen" ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <RefreshCw />
                )}{" "}
                {t("scr.rescreen")}
              </Button>
            )}
            {hasScans && job.engine === "rule" && (
              <Button
                size="sm"
                variant="outline"
                title={t("scr.rereadScansHint")}
                disabled={!!busy}
                onClick={() =>
                  void call(
                    "scans",
                    "reprocess",
                    { scope: "scans" },
                    "scr.reprocessStarted",
                  )
                }
              >
                {busy === "scans" ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <ScanLine />
                )}{" "}
                {t("scr.rereadScans")}
              </Button>
            )}
          </div>
        </div>

        <div>
          <div className="mb-1 flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">
              {t("scr.pagesTitle", { n: man.page_count })}
            </span>
            {Object.entries(man.counts).map(([k, n]) => (
              <Badge key={k} variant="outline" className={PAGE_TONE[k]}>
                {t(`scr.pageStatus.${k}` as AuthKey)}: {n}
              </Badge>
            ))}
            {man.complete && (
              <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="size-3.5" /> {t("scr.complete")}
              </span>
            )}
          </div>
          <div
            className="flex flex-wrap gap-1"
            aria-label={t("scr.pagesTitle", { n: man.page_count })}
          >
            {man.pages.map((p) => (
              <button
                type="button"
                key={p.page}
                onClick={() =>
                  setReviewPage(reviewPage === p.page ? null : p.page)
                }
                aria-pressed={reviewPage === p.page}
                className={`inline-flex h-7 min-w-7 items-center justify-center rounded border px-1 text-xs tabular-nums ${PAGE_TONE[p.status] ?? ""} ${p.acknowledged ? "line-through opacity-70" : ""} ${reviewPage === p.page ? "ring-primary ring-2" : ""}`}
                title={[
                  `p. ${p.page}`,
                  t(`scr.pageStatus.${p.status}` as AuthKey),
                  p.route ? `${t("scr.ocrRoute")}: ${p.route}` : null,
                  p.engine,
                  p.ocr_confidence != null
                    ? `OCR ${Math.round(p.ocr_confidence * 100)}%`
                    : null,
                  p.unresolved_conflicts
                    ? t("scr.ocrConflicts", { n: p.unresolved_conflicts })
                    : null,
                  p.questions ? `${p.questions} Q` : null,
                  p.underline ? `__ ${p.underline}` : null,
                  p.error,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              >
                {p.page}
              </button>
            ))}
          </div>
          <p className="text-muted-foreground mt-1 text-xs">
            {t("scr.ocrPickPage")}
          </p>
        </div>

        {reviewPage != null && (
          <OcrPageReview
            key={reviewPage}
            jobId={job.id}
            page={reviewPage}
            onClose={() => setReviewPage(null)}
          />
        )}

        {man.low_confidence_pages.length > 0 && (
          <p className="text-xs text-amber-700 dark:text-amber-400">
            {t("scr.lowConf", { pages: man.low_confidence_pages.join(", ") })}
          </p>
        )}

        {man.blocking_pages.length > 0 && (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertDescription className="space-y-2">
              <p>{t("scr.blocking", { n: man.blocking_pages.length })}</p>
              <div className="flex flex-wrap items-center gap-2">
                {failed.length > 0 && job.engine === "rule" && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!!busy}
                    onClick={() =>
                      void call(
                        "failed",
                        "reprocess",
                        { scope: "failed" },
                        "scr.reprocessStarted",
                      )
                    }
                  >
                    {busy === "failed" ? (
                      <Loader2 className="animate-spin" />
                    ) : (
                      <RefreshCw />
                    )}{" "}
                    {t("scr.retryFailed")}
                  </Button>
                )}
                <Input
                  className="h-8 max-w-72"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={t("scr.ackNote")}
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!!busy || note.trim().length < 3}
                  onClick={() =>
                    void call(
                      "ack",
                      "acknowledge-pages",
                      {
                        pages: man.blocking_pages.filter(
                          (p) =>
                            man.pages.find((x) => x.page === p)?.status !==
                            "queued",
                        ),
                        note: note.trim(),
                      },
                      "scr.ackDone",
                    )
                  }
                >
                  {t("scr.acknowledge")}
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        )}

        {sc && (
          <div className="space-y-1 text-sm">
            <div className="font-medium">{t("scr.sections")}</div>
            {sc.sections.length === 0 ? (
              <p className="text-muted-foreground text-xs">
                {t("scr.noSections")}
              </p>
            ) : (
              <ol className="flex flex-wrap gap-2">
                {sc.sections.map((s, i) => (
                  <li key={i} className="rounded-md border px-2 py-1 text-xs">
                    <span lang="ja" className="font-medium">
                      {s.label_ja}
                    </span>{" "}
                    <span className="text-muted-foreground">
                      {t("scr.pagesRange", {
                        a: s.start_page ?? "?",
                        b: s.end_page ?? "?",
                      })}
                    </span>
                  </li>
                ))}
              </ol>
            )}
            {sc.passages.length > 0 && (
              <p className="text-muted-foreground text-xs">
                {t("scr.passages", { n: sc.passages.length })}
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Tab grup section resmi (言語知識（文字・語彙）/文法/読解/聴解) + "perlu dicek". */
export function GroupTabs({
  cands,
  value,
  onChange,
}: {
  cands: Candidate[];
  value: string;
  onChange: (v: string) => void;
}) {
  const { t } = useI18n();
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: cands.length, review: 0 };
    cands.forEach((x) => {
      c[groupOf(x)] = (c[groupOf(x)] ?? 0) + 1;
      if (x.review_status === "pending" && needsReview(x)) c.review += 1;
    });
    return c;
  }, [cands]);
  if (!cands.some((c) => c.screening)) return null;
  const keys = ["all", ...SCREEN_GROUPS, "unclassified", "review"].filter(
    (k) => k === "all" || counts[k],
  );
  return (
    <div className="mb-3 flex flex-wrap gap-2" data-testid="group-tabs">
      {keys.map((k) => (
        <Button
          key={k}
          size="sm"
          variant={value === k ? "secondary" : "ghost"}
          onClick={() => onChange(k)}
        >
          <span lang="ja">
            {k === "all"
              ? t("scr.groupAll")
              : k === "review"
                ? t("scr.groupReview")
                : k === "unclassified"
                  ? t("scr.unclassified")
                  : t(`scr.group.${k}` as AuthKey)}
          </span>{" "}
          ({counts[k] ?? 0})
        </Button>
      ))}
    </div>
  );
}

export function GroupHeader({ group }: { group: string }) {
  const { t } = useI18n();
  return (
    <h3
      lang="ja"
      className="text-muted-foreground mt-4 border-b pb-1 text-sm font-semibold tracking-wide"
    >
      {group === "unclassified"
        ? t("scr.unclassified")
        : t(`scr.group.${group}` as AuthKey)}
    </h3>
  );
}

const FLAG_KEYS = new Set([
  "section_conflict",
  "heading_superseded",
  "section_from_passage",
  "possible_reading",
  "section_uncertain",
  "category_uncertain",
  "underline_missing",
  "underline_unverified",
  "audio_link_required",
  "low_ocr",
  "option_count",
  "no_answer_key",
  "question_without_passage",
]);
const EV_KEYS = [
  "n1_reading_fallback",
  "reading_fallback",
  "listening_instruction",
  "underline_detected",
  "pattern_guess",
  "heading",
  "prompt",
  "passage",
];

/** Grup, bukti, flag, dan bacaan bersama untuk satu kandidat. */
export function CandidateScreeningInfo({ cand, hidePassage = false }: { cand: Candidate; hidePassage?: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const sc = cand.screening;
  if (!sc) return null;
  const resolved = new Set(sc.resolved ?? []);
  const evidence = sc.evidence.map((e) => {
    const key = EV_KEYS.find((k) => e === k || e.startsWith(`${k}:`));
    const detail = e.includes(":") ? e.slice(e.indexOf(":") + 1) : "";
    return key
      ? `${t(`scr.ev.${key}` as AuthKey)}${detail && !detail.includes("_") ? ` ${detail}` : ""}`
      : e;
  });
  const p = cand.passage;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <Badge variant="outline" lang="ja">
          {groupOf(cand) === "unclassified"
            ? t("scr.unclassified")
            : t(`scr.group.${groupOf(cand)}` as AuthKey)}
        </Badge>
        <span className="text-muted-foreground">{t("scr.evidence")}:</span>
        {evidence.map((e, i) => (
          <Badge key={i} variant="secondary" className="font-normal" lang="ja">
            {e}
          </Badge>
        ))}
        {(sc.audio_track_refs ?? []).length > 0 && (
          <Badge variant="outline">
            {t("scr.trackRef", { t: (sc.audio_track_refs ?? []).join(", ") })}
          </Badge>
        )}
      </div>
      {sc.flags.filter((f) => f.severity === "review").length > 0 && (
        <ul
          className="space-y-0.5 rounded-md border border-amber-500/40 bg-amber-500/5 p-2 text-xs"
          data-testid="screening-flags"
        >
          <li className="font-medium">{t("scr.flagsTitle")}</li>
          {sc.flags
            .filter((f) => f.severity === "review")
            .map((f) => (
              <li
                key={f.code}
                className={
                  resolved.has(f.code)
                    ? "text-muted-foreground line-through"
                    : ""
                }
              >
                <AlertTriangle className="mr-1 inline size-3 text-amber-600" />
                {FLAG_KEYS.has(f.code)
                  ? t(`scr.flag.${f.code}` as AuthKey)
                  : f.message}
                {resolved.has(f.code) && ` (${t("scr.resolved")})`}
              </li>
            ))}
        </ul>
      )}
      {p && !hidePassage && (
        <div className="rounded-md border">
          <button
            type="button"
            className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs"
            onClick={() => setOpen((o) => !o)}
          >
            <span>
              {t("scr.sharedPassage", {
                id: p.id,
                page: p.page ?? "?",
                n: p.question_ids?.length ?? 1,
              })}
              {p.role && (
                <span className="text-muted-foreground">
                  {" "}
                  · {t(`scr.passageRole.${p.role}` as AuthKey)}
                </span>
              )}
            </span>
            {open ? (
              <ChevronUp className="size-4" />
            ) : (
              <ChevronDown className="size-4" />
            )}
          </button>
          {open && (
            <div
              lang="ja"
              className="bg-muted/40 max-h-72 overflow-auto border-t p-3 text-sm leading-relaxed whitespace-pre-wrap"
            >
              <UnderlinedText text={p.text} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** 聴解: putar audio paket (URL bertanda tangan), lihat transcript segments, dan hubungkan audio + rentang ke soal.
 * Tidak ada pemasangan otomatis: admin memilih setelah mendengar dan membaca transkrip. */
export function ListeningLink({
  cand,
  data,
  audios,
  onSaved,
}: {
  cand: Candidate;
  data: CandidateData;
  audios: PackageAudio[] | null;
  onSaved: (c: Candidate) => void;
}) {
  const { t } = useI18n();
  const [picked, setAssetId] = useState<string>("");
  const assetId = picked || data.audio_asset_id || audios?.[0]?.asset_id || "";
  const audio = audios?.find((a) => a.asset_id === assetId) ?? null;
  const segs = audio?.segments ?? [];
  const findSeg = (
    ms: number | null | undefined,
    key: "start_ms" | "end_ms",
  ) => (ms == null ? "" : (segs.find((s) => s[key] === ms)?.id ?? ""));
  const [from, setFrom] = useState<string>(
    findSeg(data.audio_start_ms, "start_ms"),
  );
  const [to, setTo] = useState<string>(findSeg(data.audio_end_ms, "end_ms"));
  const [saving, setSaving] = useState(false);
  const player = useRef<HTMLAudioElement | null>(null);
  if (!cand.screening?.requires_audio && data.category !== "listening")
    return null;
  const linkedAudio = audios?.find((a) => a.asset_id === data.audio_asset_id);

  function play(ms: number) {
    const el = player.current;
    if (!el) return;
    el.currentTime = ms / 1000;
    void el.play().catch(() => undefined);
  }

  async function save(link: boolean) {
    const a = segs.find((s) => s.id === from);
    const b = segs.find((s) => s.id === to);
    const body = {
      ...data,
      audio_asset_id: link ? assetId || null : null,
      audio_start_ms: link && a && b ? a.start_ms : null,
      audio_end_ms: link && a && b ? b.end_ms : null,
    };
    setSaving(true);
    try {
      onSaved(
        await api(`/imports/candidates/${cand.id}`, candidateSchema, {
          method: "PATCH",
          body,
        }),
      );
      toast.success(t("scr.linkSaved"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="space-y-2 rounded-md border border-sky-500/40 p-3"
      data-testid="listening-link"
    >
      <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
        <Headphones className="size-4" /> {t("scr.listenTitle")}
      </div>
      <p className="text-xs">
        {data.audio_asset_id
          ? t("scr.linked", {
              title: linkedAudio?.title ?? data.audio_asset_id.slice(0, 8),
              range:
                data.audio_start_ms != null && data.audio_end_ms != null
                  ? `${fmtMs(data.audio_start_ms)}–${fmtMs(data.audio_end_ms)}`
                  : t("scr.wholeFile"),
            })
          : t("scr.notLinked")}
      </p>
      {audios === null ? (
        <Loader2 className="size-4 animate-spin" />
      ) : audios.length === 0 ? (
        <p className="text-muted-foreground text-xs">{t("scr.noAudio")}</p>
      ) : (
        <>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="space-y-1 text-xs">
              <span>{t("scr.chooseAudio")}</span>
              <NativeSelect
                value={assetId}
                onChange={(e) => setAssetId(e.target.value)}
              >
                {audios.map((a) => (
                  <option key={a.asset_id} value={a.asset_id}>
                    {a.title}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className="space-y-1 text-xs">
              <span>{t("scr.from")}</span>
              <NativeSelect
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              >
                <option value="">{t("scr.wholeFile")}</option>
                {segs.map((s) => (
                  <option key={s.id} value={s.id}>
                    {fmtMs(s.start_ms)} {s.text.slice(0, 24)}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className="space-y-1 text-xs">
              <span>{t("scr.to")}</span>
              <NativeSelect value={to} onChange={(e) => setTo(e.target.value)}>
                <option value="">{t("scr.wholeFile")}</option>
                {segs.map((s) => (
                  <option key={s.id} value={s.id}>
                    {fmtMs(s.end_ms)} {s.text.slice(0, 24)}
                  </option>
                ))}
              </NativeSelect>
            </label>
          </div>
          {audio && (
            <audio
              ref={player}
              controls
              preload="none"
              src={audio.url}
              className="w-full"
            />
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={saving || !assetId || !!from !== !!to}
              onClick={() => void save(true)}
            >
              <Link2 /> {t("scr.linkSave")}
            </Button>
            {data.audio_asset_id && (
              <Button
                size="sm"
                variant="ghost"
                disabled={saving}
                onClick={() => void save(false)}
              >
                <Unlink /> {t("scr.unlink")}
              </Button>
            )}
            {audio && (
              <Button size="sm" variant="ghost" asChild>
                <Link
                  href={`/media/chokai?asset=${audio.asset_id}`}
                  target="_blank"
                >
                  {t("scr.openTranscript")}
                </Link>
              </Button>
            )}
          </div>
          {audio &&
            (segs.length === 0 ? (
              <p className="text-muted-foreground text-xs">
                {t("scr.noTranscript", {
                  status: audio.transcription_status ?? "-",
                })}
              </p>
            ) : (
              <details className="text-xs">
                <summary className="cursor-pointer">
                  {t("scr.transcript", { n: segs.length })}
                  {audio.engine ? ` · ${audio.engine}` : ""}
                </summary>
                <ol className="mt-1 max-h-64 space-y-0.5 overflow-auto">
                  {segs.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        className="hover:bg-muted w-full rounded px-1 text-left"
                        onClick={() => play(s.start_ms)}
                      >
                        <span className="text-muted-foreground mr-2 tabular-nums">
                          {fmtMs(s.start_ms)}–{fmtMs(s.end_ms)}
                        </span>
                        <span lang="ja">{s.text}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              </details>
            ))}
        </>
      )}
    </div>
  );
}
