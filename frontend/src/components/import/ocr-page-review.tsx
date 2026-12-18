"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2, X } from "lucide-react";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n/auth-i18n";
import { UnderlinedText } from "./screening";

const bbox = z.array(z.number()).length(4);

export const pageOcrSchema = z.object({
  page: z.number(),
  status: z.string().nullable().optional(),
  ocr_status: z.string().nullable().optional(),
  method: z.string().nullable().optional(),
  engine: z.string().nullable().optional(),
  confidence: z.number().nullable().optional(),
  error: z.string().nullable().optional(),
  route: z.string().nullable().optional(),
  route_reason: z.string().nullable().optional(),
  coord_width: z.number().nullable().optional(),
  coord_height: z.number().nullable().optional(),
  coord_unit: z.string(),
  text: z.string(),
  lines: z.array(
    z.object({
      text: z.string(),
      bbox,
      score: z.number().nullable().optional(),
      source: z.string().nullable().optional(),
      status: z.string().nullable().optional(),
      alternatives: z.record(z.string(), z.string()).optional(),
    }),
  ),
  conflicts: z.array(
    z.object({
      line: z.number(),
      bbox,
      primary: z.string(),
      alternatives: z.record(z.string(), z.string()),
      chosen: z.string().nullable(),
      resolution: z.string(),
    }),
  ),
  underlines: z.array(
    z.object({
      text: z.string(),
      bbox,
      char_start: z.number().optional(),
      char_end: z.number().optional(),
      method: z.string().optional(),
      confidence: z.number().optional(),
    }),
  ),
  underline_ambiguous: z.boolean(),
  preprocessing: z.array(z.string()),
  warnings: z.array(z.string()),
  seconds: z.number().nullable().optional(),
  lines_truncated: z.boolean().optional(),
});
export type PageOcr = z.infer<typeof pageOcrSchema>;

const LINE_TONE: Record<string, string> = {
  conflict: "border-red-500 bg-red-500/15",
  corrected: "border-amber-500 bg-amber-500/10",
  normalized: "border-amber-400 bg-amber-400/5",
  recovered: "border-sky-500 bg-sky-500/10",
  agreed: "border-emerald-500/60",
  ok: "border-emerald-500/30",
};

/** Review OCR satu halaman: gambar asli + kotak baris (warna = status cross-check) + garis bawah, berdampingan
 *  dengan teks hasil ekstraksi, konflik antar engine, dan provenance (metode, engine, preprocessing). */
export function OcrPageReview({
  jobId,
  page,
  onClose,
}: {
  jobId: string;
  page: number;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [data, setData] = useState<PageOcr | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [focus, setFocus] = useState<number | null>(null);
  const [imgW, setImgW] = useState<number | null>(null);

  useEffect(() => {
    // komponen di-mount ulang per halaman (key={page} di pemanggil), jadi state awal sudah kosong
    let live = true;
    api(`/imports/jobs/${jobId}/pages/${page}/ocr`, pageOcrSchema)
      .then((d) => live && setData(d))
      .catch((e) => live && setErr(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [jobId, page]);

  const scale = useMemo(
    () => (data?.coord_width && imgW ? imgW / data.coord_width : null),
    [data, imgW],
  );

  return (
    <div className="rounded-md border p-3" data-testid="ocr-page-review">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">
            {t("scr.ocrReviewTitle", { n: page })}
          </span>
          {data?.route && (
            <Badge variant="outline">
              {t("scr.ocrRoute")}: {data.route}
            </Badge>
          )}
          {data?.engine && <Badge variant="outline">{data.engine}</Badge>}
          {data?.confidence != null && (
            <Badge variant="outline">
              OCR {Math.round(data.confidence * 100)}%
            </Badge>
          )}
          {data?.ocr_status === "needs_review" && (
            <Badge className="bg-red-500/15 text-red-800 dark:text-red-300">
              {t("scr.pageStatus.needs_review")}
            </Badge>
          )}
        </div>
        <Button
          size="icon"
          variant="ghost"
          onClick={onClose}
          aria-label={t("scr.ocrClose")}
        >
          <X />
        </Button>
      </div>
      {err && <p className="text-destructive text-sm">{err}</p>}
      {!data && !err && <Loader2 className="animate-spin" />}
      {data && (
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="relative self-start overflow-hidden rounded border bg-white">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/v1/imports/jobs/${jobId}/pages/${page}/image`}
              alt={t("scr.ocrOriginal", { n: page })}
              className="block w-full"
              onLoad={(e) => setImgW(e.currentTarget.clientWidth)}
            />
            {scale != null &&
              data.lines.map((ln, i) => (
                <button
                  key={`l${i}`}
                  type="button"
                  title={`${ln.text}${ln.score != null ? ` · ${Math.round(ln.score * 100)}%` : ""} · ${ln.status ?? ""} · ${ln.source ?? ""}`}
                  onClick={() => setFocus(i)}
                  className={`absolute border ${LINE_TONE[ln.status ?? "ok"] ?? LINE_TONE.ok} ${focus === i ? "ring-primary ring-2" : ""}`}
                  style={{
                    left: ln.bbox[0] * scale,
                    top: ln.bbox[1] * scale,
                    width: Math.max(2, (ln.bbox[2] - ln.bbox[0]) * scale),
                    height: Math.max(2, (ln.bbox[3] - ln.bbox[1]) * scale),
                  }}
                />
              ))}
            {scale != null &&
              data.underlines.map((u, i) => (
                <span
                  key={`u${i}`}
                  title={`${t("scr.underlineMarked")}: ${u.text} (${u.method ?? ""} ${u.confidence != null ? Math.round(u.confidence * 100) + "%" : ""})`}
                  className="pointer-events-none absolute border-b-4 border-fuchsia-600"
                  style={{
                    left: u.bbox[0] * scale,
                    top: u.bbox[1] * scale,
                    width: Math.max(2, (u.bbox[2] - u.bbox[0]) * scale),
                    height: Math.max(2, (u.bbox[3] - u.bbox[1]) * scale + 3),
                  }}
                />
              ))}
          </div>
          <div className="min-w-0 space-y-3 text-sm">
            <div className="text-muted-foreground flex flex-wrap gap-2 text-xs">
              <span>{t("scr.ocrLegendConflict")}</span>
              <span>{t("scr.ocrLegendCorrected")}</span>
              <span>{t("scr.ocrLegendRecovered")}</span>
              <span>{t("scr.ocrLegendUnderline")}</span>
            </div>
            {data.route_reason && (
              <p className="text-muted-foreground text-xs">
                {data.route_reason}
              </p>
            )}
            {data.preprocessing.length > 0 && (
              <p className="text-xs">
                {t("scr.ocrPreprocessing")}: {data.preprocessing.join(", ")}
              </p>
            )}
            {data.warnings.length > 0 && (
              <ul className="list-disc pl-5 text-xs text-amber-700 dark:text-amber-400">
                {data.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
            {data.error && (
              <p className="text-destructive text-xs">{data.error}</p>
            )}
            {data.conflicts.length > 0 && (
              <div>
                <p className="mb-1 font-medium">
                  {t("scr.ocrConflicts", { n: data.conflicts.length })}
                </p>
                <ul className="space-y-1">
                  {data.conflicts.map((c, i) => (
                    <li
                      key={i}
                      className={`cursor-pointer rounded border p-2 text-xs ${c.resolution === "needs_review" ? "border-red-500/60" : "border-amber-500/50"}`}
                      onClick={() => setFocus(c.line)}
                    >
                      <div className="font-medium">
                        {c.resolution === "needs_review"
                          ? t("scr.ocrUnresolved")
                          : t("scr.ocrResolved", { how: c.resolution })}
                      </div>
                      <div lang="ja">
                        {t("scr.ocrPrimary")}: {c.primary}
                      </div>
                      {Object.entries(c.alternatives).map(([k, v]) => (
                        <div key={k} lang="ja">
                          {k}: {v}
                        </div>
                      ))}
                      {c.chosen && (
                        <div
                          lang="ja"
                          className="text-emerald-700 dark:text-emerald-400"
                        >
                          {t("scr.ocrChosen")}: {c.chosen}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {focus != null && data.lines[focus] && (
              <div className="rounded border p-2 text-xs" lang="ja">
                <div className="font-medium">{data.lines[focus].text}</div>
                {Object.entries(data.lines[focus].alternatives ?? {}).map(
                  ([k, v]) => (
                    <div key={k} className="text-muted-foreground">
                      {k}: {v}
                    </div>
                  ),
                )}
              </div>
            )}
            <div>
              <p className="mb-1 font-medium">{t("scr.ocrText")}</p>
              <pre
                lang="ja"
                className="bg-muted/40 max-h-96 overflow-auto rounded p-2 text-xs leading-relaxed whitespace-pre-wrap"
              >
                <UnderlinedText
                  text={data.text.replace(/^\[\[HALAMAN \d+\]\]\n?/, "")}
                />
              </pre>
              <p className="text-muted-foreground mt-1 text-xs">
                {t("scr.ocrEditHint")}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
