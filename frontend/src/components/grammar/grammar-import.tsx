"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { FileUp, Loader2, RotateCw, UploadCloud, X } from "lucide-react";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import { meSchema, uploadDirect, uploadViaBlob } from "@/lib/document-upload";
import { grammarJobSchema, HISTORY_LABEL, HISTORY_TONE, type GrammarJob } from "@/lib/grammar-schemas";
import { formatBytes, importConfigSchema, type ImportConfig } from "@/lib/import-schemas";
import { extOf } from "@/lib/upload-types";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/auth-i18n";

type Item = {
  key: string;
  file: File;
  status: "waiting" | "uploading" | "processing" | "done" | "error";
  pct: number;
  error?: string;
  job?: GrammarJob;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function HistoryBadge({ s }: { s: string }) {
  return <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", HISTORY_TONE[s])}>{HISTORY_LABEL[s] ?? s}</span>;
}

/** Upload banyak dokumen grammar sekaligus: validasi, progres upload, proses AI, lalu tautan review. */
export function GrammarImportUploader({ onJobDone }: { onJobDone?: (job: GrammarJob) => void }) {
  const { t: tx } = useI18n();
  const [config, setConfig] = useState<ImportConfig | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [consent, setConsent] = useState(false);
  const [vision, setVision] = useState(false);
  const [drag, setDrag] = useState(false);
  const [running, setRunning] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api("/imports/config", importConfigSchema).then(setConfig).catch(() => setConfig(null));
  }, []);

  const patch = (key: string, p: Partial<Item>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...p } : x)));

  function add(files: FileList | File[]) {
    const max = (config?.max_upload_mb ?? 25) * 1024 * 1024;
    const allowed = config?.accepted_extensions ?? [];
    const next: Item[] = [];
    for (const f of Array.from(files)) {
      const ext = extOf(f.name);
      const key = `${f.name}-${f.size}-${f.lastModified}`;
      if (items.some((x) => x.key === key)) continue;
      let error: string | undefined;
      if (allowed.length && !allowed.includes(ext)) error = tx("gi.format_ext_tidak_didukung", { ext: ext || "?" });
      else if (f.size > max) error = tx("gi.lebih_dari_mb_mb", { mb: config?.max_upload_mb ?? 25 });
      else if (f.size === 0) error = tx("gi.file_kosong");
      next.push({ key, file: f, status: error ? "error" : "waiting", pct: 0, error });
    }
    setItems((xs) => [...xs, ...next]);
  }

  const runJob = useCallback(
    async (key: string, job: GrammarJob) => {
      let j = job;
      for (let i = 0; i < 400 && j.history_status === "processing"; i++) {
        patch(key, { job: j, pct: j.progress_pct });
        if (j.retry_after_seconds) await sleep(j.retry_after_seconds * 1000);
        j = await api(`/grammar/imports/jobs/${j.id}/step`, grammarJobSchema, { method: "POST" });
      }
      patch(key, { job: j, status: j.history_status === "failed" ? "error" : "done", pct: 100, error: j.history_status === "failed" ? j.errors[0] : undefined });
      onJobDone?.(j);
    },
    [onJobDone],
  );

  async function start() {
    if (!config) return;
    const aiOn = config.ai_configured;
    if (aiOn && !consent) {
      toast.error(tx("gi.centang_persetujuan_pengiriman_isi_dokum"));
      return;
    }
    setRunning(true);
    let userId: string | null = null;
    if (config.upload_mode === "blob") userId = (await api("/users/me", meSchema)).id;
    for (const it of items.filter((x) => x.status === "waiting")) {
      try {
        patch(it.key, { status: "uploading", pct: 0 });
        const doc =
          config.upload_mode === "blob" && userId
            ? await uploadViaBlob(it.file, userId, "", (pct) => patch(it.key, { pct }))
            : await uploadDirect(it.file, "");
        patch(it.key, { status: "processing", pct: 0 });
        const job = await api("/grammar/imports/jobs", grammarJobSchema, {
          method: "POST",
          body: { document_id: doc.id, ai_consent: consent, vision },
        });
        if (job.reused) toast.message(tx("gi.name_sudah_pernah_diimport_membuka", { name: it.file.name }));
        await runJob(it.key, job);
      } catch (e) {
        patch(it.key, { status: "error", error: e instanceof Error ? e.message : tx("gi.gagal") });
      }
    }
    setRunning(false);
  }

  const waiting = items.filter((x) => x.status === "waiting").length;
  return (
    <div className="space-y-3" data-testid="grammar-uploader">
      <div
        role="button"
        tabIndex={0}
        onClick={() => input.current?.click()}
        onKeyDown={(e) => e.key === "Enter" && input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          add(e.dataTransfer.files);
        }}
        className={cn(
          "flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed p-6 text-center transition-colors",
          drag ? "border-primary bg-primary/5" : "hover:border-primary/50",
        )}
      >
        <UploadCloud className="text-muted-foreground size-8" />
        <p className="font-medium">{tx("gi.tarik_dan_lepas_file_di")}</p>
        <p className="text-muted-foreground text-xs">
          {tx("gi.pdf_docx_xlsx_pptx_txt")} {config?.max_upload_mb ?? 25} {tx("gi.mb_per_file_scan_foto")}
        </p>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          data-testid="grammar-file-input"
          accept={(config?.accepted_extensions ?? []).map((e) => `.${e}`).join(",")}
          onChange={(e) => {
            if (e.target.files) add(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {items.length > 0 && (
        <ul className="space-y-2">
          {items.map((it) => (
            <li key={it.key} className="rounded-md border p-2 text-sm" data-testid="upload-item">
              <div className="flex items-center gap-2">
                <FileUp className="size-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{it.file.name}</span>
                <span className="text-muted-foreground text-xs">{formatBytes(it.file.size)}</span>
                {it.job ? <HistoryBadge s={it.job.history_status} /> : <Badge variant="outline">{{ waiting: tx("gi.siap"), uploading: tx("gi.upload"), processing: tx("gi.memproses"), done: tx("gi.selesai"), error: tx("gi.gagal") }[it.status]}</Badge>}
                {!running && it.status !== "processing" && it.status !== "uploading" && (
                  <Button size="icon" variant="ghost" className="size-6" aria-label={tx("gi.buang")} onClick={() => setItems((xs) => xs.filter((x) => x.key !== it.key))}>
                    <X />
                  </Button>
                )}
              </div>
              {(it.status === "uploading" || it.status === "processing") && <Progress value={it.pct} className="mt-2 h-1.5" />}
              {it.status === "processing" && it.job && (
                <p className="text-muted-foreground mt-1 text-xs">
                  {tx("gi.bagian")} {it.job.done_units}/{it.job.total_units} · {it.job.extracted} {tx("gi.pola_terdeteksi")}
                </p>
              )}
              {it.error && <p className="text-destructive mt-1 text-xs">{it.error}</p>}
              {it.job && it.job.history_status !== "processing" && (
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                  <span>
                    {it.job.extracted} {tx("gi.pola_terdeteksi2")} {it.job.pending} {tx("gi.menunggu_review")}
                  </span>
                  {it.job.warnings.map((w, i) => (
                    <span key={i} className="text-amber-700">
                      {w}
                    </span>
                  ))}
                  <Button asChild size="sm" variant="link" className="h-auto p-0">
                    <Link href={`/grammar/import/${it.job.id}`} data-testid="open-review">
                      {tx("gi.buka_review")}
                    </Link>
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {config?.ai_configured ? (
        <div className="space-y-2 rounded-md border p-3 text-sm">
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1" data-testid="grammar-consent" />
            <span>
              {tx("gi.saya_setuju_isi_dokumen_dikirim")}{config.ai_provider}{tx("gi.untuk_mendeteksi_pola_grammar_saya")}
              {config.ai_data_notice && <span className="text-muted-foreground block text-xs">{config.ai_data_notice}</span>}
            </span>
          </label>
          <div className="flex items-center gap-2">
            <Switch id="g-vision" checked={vision} onCheckedChange={setVision} />
            <Label htmlFor="g-vision" className="text-sm font-normal">
              {tx("gi.baca_semua_halaman_pdf_sebagai")}
            </Label>
          </div>
        </div>
      ) : (
        config && <p className="text-muted-foreground text-xs">{tx("gi.ai_belum_aktif_hanya_baris")}</p>
      )}
      <Button onClick={() => void start()} disabled={running || waiting === 0 || !config || config.upload_mode === "unavailable"} data-testid="grammar-start-import">
        {running ? <Loader2 className="animate-spin" /> : <UploadCloud />} {tx("gi.upload_dan_proses")} {waiting > 0 ? `(${waiting})` : ""}
      </Button>
    </div>
  );
}

/** Riwayat import grammar: status, jumlah terdeteksi/diimport/ditolak, error, buka lagi hasilnya. */
export function GrammarImportHistory({ refreshKey = 0 }: { refreshKey?: number }) {
  const { t: tx } = useI18n();
  const [jobs, setJobs] = useState<GrammarJob[] | null>(null);
  const load = useCallback(() => {
    api("/grammar/imports/jobs", z.array(grammarJobSchema))
      .then(setJobs)
      .catch(() => setJobs([]));
  }, []);
  useEffect(() => {
    load();
  }, [load, refreshKey]);

  if (jobs === null) return <p className="text-muted-foreground text-sm">{tx("gi.memuat_riwayat")}</p>;
  if (!jobs.length) return <p className="text-muted-foreground text-sm">{tx("gi.belum_ada_dokumen_grammar_yang")}</p>;
  return (
    <Card className="py-0">
      <CardContent className="overflow-x-auto px-0">
        <Table data-testid="grammar-history">
          <TableHeader>
            <TableRow>
              <TableHead>{tx("gi.dokumen")}</TableHead>
              <TableHead>{tx("gi.tanggal")}</TableHead>
              <TableHead>{tx("gi.status")}</TableHead>
              <TableHead className="text-right">{tx("gi.terdeteksi")}</TableHead>
              <TableHead className="text-right">{tx("gi.disetujui")}</TableHead>
              <TableHead className="text-right">{tx("gi.diimport_baru")}</TableHead>
              <TableHead className="text-right">{tx("gi.ditolak")}</TableHead>
              <TableHead>{tx("gi.error")}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {jobs.map((j) => (
              <TableRow key={j.id}>
                <TableCell className="max-w-48 truncate font-medium">{j.document_filename}</TableCell>
                <TableCell className="text-xs whitespace-nowrap">{new Date(j.created_at).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })}</TableCell>
                <TableCell>
                  <HistoryBadge s={j.history_status} />
                </TableCell>
                <TableCell className="text-right">{j.extracted}</TableCell>
                <TableCell className="text-right">{j.approved}</TableCell>
                <TableCell className="text-right">{j.imported}</TableCell>
                <TableCell className="text-right">{j.rejected}</TableCell>
                <TableCell className="text-destructive max-w-48 truncate text-xs" title={j.errors.join("\n")}>
                  {j.errors.length ? tx("gi.length_error", { length: j.errors.length }) : "-"}
                </TableCell>
                <TableCell>
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/grammar/import/${j.id}`}>{j.history_status === "processing" ? <RotateCw /> : null}{tx("gi.buka")}</Link>
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
