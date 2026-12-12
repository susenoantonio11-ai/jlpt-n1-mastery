"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  Loader2,
  Pause,
  Pencil,
  Play,
  Sparkles,
  X,
} from "lucide-react";
import { AnswerOriginBadge, CategoryBadge } from "@/components/questions/badges";
import { StemText } from "@/components/questions/japanese-text";
import { PageHeader } from "@/components/layout/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { CollectZone } from "@/components/collect/collect-provider";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import {
  ACTIVE_STATUSES,
  approveOutSchema,
  candidateListSchema,
  candidateSchema,
  JOB_STATUS_LABEL,
  jobSchema,
  type Candidate,
  type CandidateData,
  type ImportJob,
} from "@/lib/import-schemas";
import { CATEGORY_LABEL } from "@/lib/labels";
import { DIFFICULTY_LABEL, QUESTION_TYPES } from "@/lib/question-schemas";
import { CATEGORIES } from "@/lib/schemas";

type Filter = "pending" | "approved" | "rejected" | "all";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Menjalankan job langkah demi langkah dari browser (tanpa antrean di server). */
function useJobRunner(jobId: string) {
  const [job, setJob] = useState<ImportJob | null>(null);
  const [running, setRunning] = useState(false);
  const [waitLeft, setWaitLeft] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const stopRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const j = await api(`/imports/jobs/${jobId}`, jobSchema);
      setJob(j);
      return j;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat proses");
      return null;
    }
  }, [jobId]);

  const run = useCallback(async () => {
    stopRef.current = false;
    setRunning(true);
    setError(null);
    let failures = 0;
    try {
      while (!stopRef.current) {
        let j: ImportJob;
        try {
          j = await api(`/imports/jobs/${jobId}/step`, jobSchema, { method: "POST" });
          failures = 0;
        } catch (e) {
          // Timeout jaringan atau function: hasil unit sebelumnya sudah tersimpan, cukup coba lagi
          failures += 1;
          if (failures >= 4) {
            setError(e instanceof Error ? e.message : "Koneksi terputus");
            break;
          }
          await sleep(3000 * failures);
          continue;
        }
        setJob(j);
        if (!ACTIVE_STATUSES.includes(j.status)) break;
        const wait = j.retry_after_seconds ?? 1;
        for (let s = wait; s > 0 && !stopRef.current; s--) {
          setWaitLeft(s);
          await sleep(1000);
        }
        setWaitLeft(0);
      }
    } finally {
      setRunning(false);
      setWaitLeft(0);
    }
  }, [jobId]);

  useEffect(() => () => void (stopRef.current = true), []);

  return { job, setJob, load, run, running, waitLeft, error, stop: () => (stopRef.current = true) };
}

export function JobReview() {
  const { id } = useParams<{ id: string }>();
  const runner = useJobRunner(id);
  const { job, load, run } = runner;
  const [cands, setCands] = useState<Candidate[] | null>(null);
  const [filter, setFilter] = useState<Filter>("pending");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [tags, setTags] = useState("");
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  const reviewable = job && !ACTIVE_STATUSES.includes(job.status) && job.candidates > 0;

  const loadCandidates = useCallback(async () => {
    const r = await api(`/imports/jobs/${id}/candidates`, candidateListSchema);
    setCands(r.items);
  }, [id]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void load().then((j) => {
      if (j && ACTIVE_STATUSES.includes(j.status)) void run();
    });
  }, [load, run]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- muat kandidat setelah proses selesai
    if (reviewable) void loadCandidates().catch((e) => toast.error(e instanceof Error ? e.message : "Gagal memuat kandidat"));
  }, [reviewable, loadCandidates]);

  const visible = useMemo(
    () => (cands ?? []).filter((c) => filter === "all" || c.review_status === filter),
    [cands, filter],
  );
  const counts = useMemo(() => {
    const c = { pending: 0, approved: 0, rejected: 0, all: cands?.length ?? 0 };
    cands?.forEach((x) => (c[x.review_status] += 1));
    return c;
  }, [cands]);

  function replace(c: Candidate) {
    setCands((list) => list?.map((x) => (x.id === c.id ? c : x)) ?? null);
  }

  async function approve(ids: string[]) {
    if (!ids.length) return;
    setBusy(true);
    try {
      const tagList = tags.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 10);
      const r = await api("/imports/candidates/approve", approveOutSchema, { method: "POST", body: { ids, tags: tagList } });
      if (r.approved) toast.success(`${r.approved} soal disimpan ke Question Bank`);
      r.skipped.forEach((s) => toast.warning(`Dilewati: ${s.reason}`));
      setSelected(new Set());
      await Promise.all([loadCandidates(), load()]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menyimpan");
    } finally {
      setBusy(false);
    }
  }

  async function reject(ids: string[]) {
    if (!ids.length) return;
    setBusy(true);
    try {
      await api("/imports/candidates/reject", null, { method: "POST", body: { ids } });
      setSelected(new Set());
      await Promise.all([loadCandidates(), load()]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menolak");
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    runner.stop();
    try {
      runner.setJob(await api(`/imports/jobs/${id}/cancel`, jobSchema, { method: "POST" }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal membatalkan");
    }
  }

  if (!job) {
    return runner.error ? (
      <Alert variant="destructive">
        <AlertTitle>Tidak bisa membuka proses import</AlertTitle>
        <AlertDescription>{runner.error}</AlertDescription>
      </Alert>
    ) : (
      <Skeleton className="h-96 w-full" />
    );
  }

  const active = ACTIVE_STATUSES.includes(job.status);
  const selectable = visible.filter((c) => c.review_status === "pending" && c.data);
  const allSelected = selectable.length > 0 && selectable.every((c) => selected.has(c.id));

  return (
    <CollectZone source={{ module: "import", documentId: job.document_id, label: job.document_filename }}>
      <PageHeader
        title="Review hasil import"
        description={
          <span className="inline-flex items-center gap-1">
            <FileText className="size-4" /> {job.document_filename}
          </span>
        }
        actions={
          <Button variant="outline" asChild>
            <Link href="/import">
              <ArrowLeft /> Semua dokumen
            </Link>
          </Button>
        }
      />

      <Card className="mb-4">
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={job.status === "failed" ? "destructive" : "secondary"}>{JOB_STATUS_LABEL[job.status]}</Badge>
            {job.engine === "rule" ? (
              <Badge variant="outline">Detektor pola teks (tanpa AI)</Badge>
            ) : (
              <Badge variant="outline">
                <Sparkles /> {job.llm_provider} {job.llm_model}
              </Badge>
            )}
            <span className="text-muted-foreground text-sm">
              {job.done_units}/{job.total_units} bagian diproses · {job.candidates} kandidat soal
              {job.answer_key_found > 0 && ` · ${job.answer_key_found} kunci jawaban terbaca dari daftar kunci`}
            </span>
          </div>
          {active && (
            <>
              <Progress value={job.progress_pct} />
              <div className="flex flex-wrap items-center gap-2 text-sm">
                {runner.running ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    {runner.waitLeft > 1 ? (
                      <span>
                        Batas pemakaian AI tercapai, lanjut otomatis dalam {runner.waitLeft} detik
                        {job.error_message ? ` (${job.error_message})` : ""}.
                      </span>
                    ) : (
                      <span>Memproses... Biarkan halaman ini terbuka. Proses bisa dilanjutkan nanti bila tertutup.</span>
                    )}
                    <Button size="sm" variant="outline" onClick={runner.stop}>
                      <Pause /> Jeda
                    </Button>
                  </>
                ) : (
                  <Button size="sm" onClick={() => void run()}>
                    <Play /> Lanjutkan
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => void cancel()}>
                  <X /> Batalkan
                </Button>
              </div>
            </>
          )}
          {runner.error && <p className="text-destructive text-sm">{runner.error}</p>}
          {job.status === "failed" && job.error_message && (
            <Alert variant="destructive">
              <AlertTriangle />
              <AlertTitle>Proses gagal</AlertTitle>
              <AlertDescription>{job.error_message}</AlertDescription>
            </Alert>
          )}
          {job.warnings.length > 0 && (
            <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
              {job.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          {job.units.some((u) => u.status === "failed" || u.status === "skipped") && (
            <details className="text-sm">
              <summary className="cursor-pointer">Bagian yang dilewati atau gagal</summary>
              <ul className="mt-2 space-y-1">
                {job.units
                  .filter((u) => u.status === "failed" || u.status === "skipped")
                  .map((u) => (
                    <li key={u.index}>
                      Halaman {u.pages.join(", ") || "-"}: {u.error ?? u.status}
                    </li>
                  ))}
              </ul>
            </details>
          )}
        </CardContent>
      </Card>

      {!active && job.candidates === 0 && job.status !== "failed" && (
        <Alert>
          <AlertTitle>Tidak ada soal terdeteksi</AlertTitle>
          <AlertDescription>
            Dokumen ini tidak memuat pola soal pilihan ganda yang bisa dikenali. Coba proses dengan AI, atau tambahkan soal
            secara manual di Question Bank.
          </AlertDescription>
        </Alert>
      )}

      {reviewable && (
        <>
          <Alert className="mb-3" data-testid="save-guide">
            <AlertTitle>Simpan soal ke Question Bank</AlertTitle>
            <AlertDescription>
              <ol className="list-decimal space-y-0.5 pl-4">
                <li>Periksa tiap soal, perbaiki teks atau kunci lewat tombol Edit bila perlu.</li>
                <li>Centang soal yang benar (atau &quot;Pilih semua&quot;), lalu klik <b>Simpan ke Question Bank</b>.</li>
                <li>Soal tersimpan langsung bisa dipakai di Practice Center, Mock Exam, dan pembahasan AI.</li>
              </ol>
              {counts.approved > 0 && (
                <Button asChild size="sm" className="mt-2">
                  <Link href={`/questions?source_document_id=${job.document_id}`}>Lihat {counts.approved} soal tersimpan di Question Bank</Link>
                </Button>
              )}
            </AlertDescription>
          </Alert>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {(["pending", "approved", "rejected", "all"] as Filter[]).map((f) => (
              <Button key={f} size="sm" variant={filter === f ? "default" : "outline"} onClick={() => setFilter(f)}>
                {{ pending: "Belum direview", approved: "Disimpan", rejected: "Ditolak", all: "Semua" }[f]} ({counts[f]})
              </Button>
            ))}
          </div>

          {filter === "pending" && selectable.length > 0 && (
            <Card className="bg-muted/40 mb-3">
              <CardContent className="flex flex-col gap-3 md:flex-row md:items-end">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={(e) => setSelected(e.target.checked ? new Set(selectable.map((c) => c.id)) : new Set())}
                  />
                  Pilih semua ({selected.size} dipilih)
                </label>
                <div className="flex-1 space-y-1">
                  <Label htmlFor="tags" className="text-xs">
                    Tag untuk soal yang disimpan (opsional, pisahkan dengan koma)
                  </Label>
                  <Input id="tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="mis. latihan-bab-3, buku-A" />
                </div>
                <div className="flex gap-2">
                  <Button disabled={!selected.size || busy} onClick={() => void approve([...selected])}>
                    <Check /> Simpan ke Question Bank ({selected.size})
                  </Button>
                  <Button variant="outline" disabled={!selected.size || busy} onClick={() => void reject([...selected])}>
                    <X /> Tolak terpilih
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {cands === null ? (
            <Skeleton className="h-64 w-full" />
          ) : visible.length === 0 ? (
            <p className="text-muted-foreground py-8 text-center text-sm">
              {filter === "pending" ? "Semua kandidat sudah direview." : "Tidak ada kandidat di sini."}
            </p>
          ) : (
            <div className="space-y-3">
              {visible.map((c) => (
                <CandidateCard
                  key={c.id}
                  cand={c}
                  busy={busy}
                  checked={selected.has(c.id)}
                  onCheck={(on) =>
                    setSelected((s) => {
                      const n = new Set(s);
                      if (on) n.add(c.id);
                      else n.delete(c.id);
                      return n;
                    })
                  }
                  onApprove={() => void approve([c.id])}
                  onReject={() => void reject([c.id])}
                  onSaved={replace}
                />
              ))}
            </div>
          )}
        </>
      )}
    </CollectZone>
  );
}

function Highlight({ text, spans }: { text: string; spans: string[] }) {
  const parts = useMemo(() => {
    const valid = spans.filter((s) => s && text.includes(s));
    if (!valid.length) return [text];
    const re = new RegExp(`(${valid.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "g");
    return text.split(re);
  }, [text, spans]);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="rounded bg-amber-200/70 px-0.5 dark:bg-amber-500/30" title="Bagian ini kurang yakin terbaca">
            {p}
          </mark>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </>
  );
}

function ConfidenceMeter({ value }: { value: number | null }) {
  if (value === null) return null;
  const pct = Math.round(value * 100);
  const tone = value >= 0.8 ? "bg-emerald-500" : value >= 0.5 ? "bg-amber-500" : "bg-red-500";
  const label = value >= 0.8 ? "Yakin" : value >= 0.5 ? "Cukup yakin" : "Kurang yakin";
  return (
    <span className="inline-flex items-center gap-1.5 text-xs" title={`Keyakinan deteksi ${pct}%`}>
      <span className="bg-muted h-1.5 w-14 overflow-hidden rounded-full">
        <span className={`block h-full ${tone}`} style={{ width: `${pct}%` }} />
      </span>
      {label} {pct}%
    </span>
  );
}

function CandidateCard({
  cand,
  busy,
  checked,
  onCheck,
  onApprove,
  onReject,
  onSaved,
}: {
  cand: Candidate;
  busy: boolean;
  checked: boolean;
  onCheck: (on: boolean) => void;
  onApprove: () => void;
  onReject: () => void;
  onSaved: (c: Candidate) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const d = cand.data;
  const pending = cand.review_status === "pending";
  const spans = cand.uncertain_spans;
  const aiSuggested = cand.answer_source === "ai_suggested" && !d?.answer_confirmed;

  return (
    <Card className={cand.review_status === "rejected" ? "opacity-60" : undefined}>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {pending && d && (
            <input type="checkbox" checked={checked} onChange={(e) => onCheck(e.target.checked)} aria-label="Pilih kandidat" />
          )}
          <span className="font-medium">
            {cand.section ? `${cand.section} · ` : ""}No. {cand.number ?? cand.sequence_no}
          </span>
          {cand.page && <span className="text-muted-foreground">hal. {cand.page}</span>}
          {d && <CategoryBadge category={d.category} />}
          <ConfidenceMeter value={cand.confidence} />
          {cand.edited && <Badge variant="outline">Diedit</Badge>}
          {cand.review_status === "approved" && <Badge>Disimpan</Badge>}
          {cand.review_status === "rejected" && <Badge variant="secondary">Ditolak</Badge>}
        </div>

        {cand.duplicate_question_id && pending && (
          <Alert>
            <Copy />
            <AlertTitle>Kemungkinan duplikat</AlertTitle>
            <AlertDescription>
              Soal yang sama persis sudah ada.{" "}
              <Link className="underline" href={`/questions/${cand.duplicate_question_id}`} target="_blank">
                Lihat soal
              </Link>
            </AlertDescription>
          </Alert>
        )}

        {!d ? (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertTitle>Struktur belum lengkap</AlertTitle>
            <AlertDescription>{cand.invalid_reason}</AlertDescription>
          </Alert>
        ) : editing ? (
          <CandidateEditor
            cand={cand}
            data={d}
            onCancel={() => setEditing(false)}
            onSaved={(c) => {
              onSaved(c);
              setEditing(false);
            }}
          />
        ) : (
          <div className="space-y-2">
            {d.prompt_ja && (
              <p lang="ja" className="text-muted-foreground text-sm">
                {d.prompt_ja}
              </p>
            )}
            {d.passage_ja && (
              <div lang="ja" className="bg-muted/50 max-h-60 overflow-auto rounded-md p-3 text-sm whitespace-pre-wrap">
                <Highlight text={d.passage_ja} spans={spans} />
              </div>
            )}
            {spans.length ? (
              <p lang="ja" className="text-base leading-relaxed">
                <Highlight text={d.stem_ja} spans={spans} />
              </p>
            ) : (
              <StemText text={d.stem_ja} target={d.target_text} className="text-base leading-relaxed" />
            )}
            <ol className="grid gap-1 sm:grid-cols-2">
              {d.options.map((o, i) => {
                const correct = d.correct_position === i + 1;
                return (
                  <li
                    key={i}
                    lang="ja"
                    className={`rounded-md border px-3 py-1.5 text-sm ${
                      correct ? (aiSuggested ? "border-violet-500/60 bg-violet-500/10" : "border-emerald-500/60 bg-emerald-500/10") : ""
                    }`}
                  >
                    <span className="text-muted-foreground mr-2">{i + 1}.</span>
                    <Highlight text={o} spans={spans} />
                  </li>
                );
              })}
            </ol>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {d.correct_position === null ? (
                <AnswerOriginBadge origin="unknown" />
              ) : d.answer_confirmed ? (
                <AnswerOriginBadge origin="user_verified" />
              ) : (
                <AnswerOriginBadge origin={cand.answer_origin} />
              )}
              {cand.answer_evidence && cand.answer_source === "document" && (
                <span className="text-muted-foreground text-xs" lang="ja">
                  Bukti: {cand.answer_evidence}
                </span>
              )}
            </div>
            {aiSuggested && (
              <p className="text-xs text-violet-700 dark:text-violet-400">
                Jawaban ini tebakan AI, bukan dari dokumen. Bila disimpan tanpa dikonfirmasi, soal ditandai perlu verifikasi.
              </p>
            )}
            {d.explanation && (
              <p className="text-muted-foreground text-sm whitespace-pre-wrap">
                <span className="font-medium">Penjelasan dari dokumen:</span> {d.explanation}
              </p>
            )}
            <FigurePreview cand={cand} data={d} />
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {pending && d && !editing && (
            <>
              <Button size="sm" disabled={busy} onClick={onApprove}>
                <Check /> Simpan
              </Button>
              <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                <Pencil /> Edit
              </Button>
            </>
          )}
          {pending && !editing && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={onReject}>
              <X /> Tolak
            </Button>
          )}
          {cand.question_id && (
            <Button size="sm" variant="outline" asChild>
              <Link href={`/questions/${cand.question_id}`}>Buka di Question Bank</Link>
            </Button>
          )}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setShowSource((s) => !s)}>
            {showSource ? <ChevronUp /> : <ChevronDown />} Teks asli
          </Button>
        </div>
        {showSource && (
          <pre lang="ja" className="bg-muted max-h-64 overflow-auto rounded-md p-3 text-xs whitespace-pre-wrap">
            {cand.source_excerpt}
          </pre>
        )}
      </CardContent>
    </Card>
  );
}

function hasFigure(cand: Candidate): boolean {
  const box = (cand.raw as Record<string, unknown> | null)?.figure_box;
  return Array.isArray(box) && box.length === 4;
}

/** Pratinjau potongan gambar soal (dipotong dari halaman dokumen) dan penjelasan isinya. */
function FigurePreview({ cand, data }: { cand: Candidate; data: CandidateData }) {
  const [failed, setFailed] = useState(false);
  const show = hasFigure(cand);
  if (!show && !data.figure_description) return null;
  return (
    <div className="space-y-2 rounded-md border border-dashed p-3" data-testid="figure-preview">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">Gambar soal</span>
        <Badge variant="outline" className="border-amber-400 text-amber-700">
          Lokasi dan penjelasan dari AI, perlu dicek
        </Badge>
        {show && data.include_figure === false && <Badge variant="secondary">Tidak disimpan</Badge>}
      </div>
      {show &&
        (failed ? (
          <p className="text-muted-foreground text-xs">Pratinjau gambar gagal dibuat dari halaman ini.</p>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- PNG dinamis dari API, bukan aset statis
          <img
            src={`/api/v1/imports/candidates/${cand.id}/figure`}
            alt={`Gambar soal no. ${cand.number ?? cand.sequence_no}`}
            loading="lazy"
            className="max-h-72 rounded border bg-white object-contain"
            onError={() => setFailed(true)}
          />
        ))}
      {data.figure_description && <p className="text-sm whitespace-pre-wrap">{data.figure_description}</p>}
    </div>
  );
}

function CandidateEditor({
  cand,
  data,
  onCancel,
  onSaved,
}: {
  cand: Candidate;
  data: CandidateData;
  onCancel: () => void;
  onSaved: (c: Candidate) => void;
}) {
  const [f, setF] = useState<CandidateData>(data);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof CandidateData>(k: K, v: CandidateData[K]) => setF((x) => ({ ...x, [k]: v }));

  async function save() {
    const opts = f.options.map((o) => o.trim());
    if (!f.stem_ja.trim()) return setErr("Teks soal wajib diisi");
    if (opts.some((o) => !o)) return setErr("Pilihan jawaban tidak boleh kosong");
    if (new Set(opts).size !== opts.length) return setErr("Pilihan jawaban tidak boleh ada yang sama");
    setSaving(true);
    setErr(null);
    try {
      const body = {
        ...f,
        options: opts,
        prompt_ja: f.prompt_ja?.trim() || null,
        passage_ja: f.passage_ja?.trim() || null,
        target_text: f.target_text?.trim() || null,
        explanation: f.explanation?.trim() || null,
        answer_confirmed: f.correct_position !== null && f.answer_confirmed,
      };
      onSaved(await api(`/imports/candidates/${cand.id}`, candidateSchema, { method: "PATCH", body }));
      toast.success("Perubahan disimpan");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Gagal menyimpan");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label>Kategori</Label>
          <NativeSelect value={f.category} onChange={(e) => set("category", e.target.value as CandidateData["category"])}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABEL[c].id}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1">
          <Label>Tipe soal</Label>
          <NativeSelect value={f.question_type ?? ""} onChange={(e) => set("question_type", e.target.value || null)}>
            <option value="">Tidak ditentukan</option>
            {QUESTION_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1">
          <Label>Kesulitan</Label>
          <NativeSelect value={f.difficulty} onChange={(e) => set("difficulty", Number(e.target.value))}>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}. {DIFFICULTY_LABEL[n]}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>
      <div className="space-y-1">
        <Label>Instruksi (問題文)</Label>
        <Input lang="ja" value={f.prompt_ja ?? ""} onChange={(e) => set("prompt_ja", e.target.value)} />
      </div>
      <div className="space-y-1">
        <Label>Bacaan (opsional)</Label>
        <Textarea lang="ja" rows={3} value={f.passage_ja ?? ""} onChange={(e) => set("passage_ja", e.target.value)} />
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <div className="space-y-1">
          <Label>Teks soal</Label>
          <Textarea lang="ja" rows={2} value={f.stem_ja} onChange={(e) => set("stem_ja", e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label>Kata yang digarisbawahi</Label>
          <Input lang="ja" value={f.target_text ?? ""} onChange={(e) => set("target_text", e.target.value)} />
        </div>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Pilihan jawaban (pilih bulatan untuk kunci)</legend>
        {f.options.map((o, i) => (
          <div key={i} className="flex items-center gap-2">
            <input
              type="radio"
              name={`ans-${cand.id}`}
              checked={f.correct_position === i + 1}
              onChange={() => setF((x) => ({ ...x, correct_position: i + 1 }))}
              aria-label={`Jadikan pilihan ${i + 1} kunci jawaban`}
            />
            <span className="text-muted-foreground w-4 text-sm">{i + 1}.</span>
            <Input
              lang="ja"
              value={o}
              onChange={(e) => set("options", f.options.map((x, j) => (j === i ? e.target.value : x)))}
            />
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          {f.options.length < 6 && (
            <Button size="sm" variant="outline" type="button" onClick={() => set("options", [...f.options, ""])}>
              Tambah pilihan
            </Button>
          )}
          {f.options.length > 2 && (
            <Button
              size="sm"
              variant="ghost"
              type="button"
              onClick={() =>
                setF((x) => ({
                  ...x,
                  options: x.options.slice(0, -1),
                  correct_position: x.correct_position && x.correct_position > x.options.length - 1 ? null : x.correct_position,
                }))
              }
            >
              Hapus pilihan terakhir
            </Button>
          )}
          <Button size="sm" variant="ghost" type="button" onClick={() => setF((x) => ({ ...x, correct_position: null, answer_confirmed: false }))}>
            Kosongkan kunci
          </Button>
        </div>
      </fieldset>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          disabled={f.correct_position === null}
          checked={f.answer_confirmed}
          onChange={(e) => set("answer_confirmed", e.target.checked)}
        />
        <span>
          Saya sudah memeriksa kunci jawaban ini (soal akan ditandai &quot;Kunci diverifikasi user&quot;).
        </span>
      </label>
      <div className="space-y-1">
        <Label>Penjelasan (opsional)</Label>
        <Textarea rows={2} value={f.explanation ?? ""} onChange={(e) => set("explanation", e.target.value)} />
      </div>
      {(hasFigure(cand) || f.figure_description) && (
        <div className="space-y-2 rounded-md border p-3">
          {hasFigure(cand) && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={f.include_figure !== false}
                onChange={(e) => set("include_figure", e.target.checked)}
              />
              Simpan potongan gambar soal ke folder dan tempel ke soal
            </label>
          )}
          <Label>Penjelasan gambar</Label>
          <Textarea
            rows={3}
            value={f.figure_description ?? ""}
            onChange={(e) => set("figure_description", e.target.value)}
            placeholder="Isi gambar, misalnya: empat pilihan berupa gambar ruang rapat, lobi, kantin, perpustakaan"
          />
          <p className="text-muted-foreground text-xs">
            Dibuat AI dari halaman dokumen. Bila kamu ubah, penjelasan disimpan sebagai tulisan kamu (terverifikasi).
          </p>
        </div>
      )}
      {err && <p className="text-destructive text-sm">{err}</p>}
      <div className="flex gap-2">
        <Button size="sm" onClick={() => void save()} disabled={saving}>
          {saving && <Loader2 className="animate-spin" />} Simpan perubahan
        </Button>
        <Button size="sm" variant="outline" onClick={onCancel}>
          Batal
        </Button>
      </div>
    </div>
  );
}
