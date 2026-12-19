"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  packageAudioListSchema,
  type PackageAudio,
  SCREEN_GROUPS,
} from "@/lib/import-schemas";
import { CATEGORY_LABEL } from "@/lib/labels";
import { DIFFICULTY_LABEL, QUESTION_TYPES } from "@/lib/question-schemas";
import { CATEGORIES } from "@/lib/schemas";
import { tNow, useI18n } from "@/lib/i18n/auth-i18n";
import {
  CandidateScreeningInfo,
  GroupHeader,
  GroupTabs,
  groupOf,
  ListeningLink,
  needsReview,
  ScreeningPanel,
  UnderlinedText,
} from "@/components/import/screening";
import { PassageGroupCard, passageRecordOf, passagesOf } from "@/components/import/passage-groups";
import { adminQuestionPath, QUESTION_BANK_HOME } from "@/lib/question-links";

type Filter = "pending" | "approved" | "rejected" | "all";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Menjalankan job langkah demi langkah dari browser (tanpa antrean di server). */
export function useJobRunner(jobId: string) {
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
      setError(e instanceof Error ? e.message : tNow("imx.gagal_memuat_proses"));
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
            setError(e instanceof Error ? e.message : tNow("imx.koneksi_terputus"));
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
  const { t: tx } = useI18n();
  const { id } = useParams<{ id: string }>();
  const runner = useJobRunner(id);
  const { job, load, run } = runner;
  const [cands, setCands] = useState<Candidate[] | null>(null);
  const [filter, setFilter] = useState<Filter>("pending");
  const [group, setGroup] = useState("all");
  const [audios, setAudios] = useState<PackageAudio[] | null>(null);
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
    if (reviewable) void loadCandidates().catch((e) => toast.error(e instanceof Error ? e.message : tNow("imx.gagal_memuat_kandidat")));
  }, [reviewable, loadCandidates]);

  const hasListening = useMemo(
    () => (cands ?? []).some((c) => c.screening?.requires_audio || c.data?.category === "listening"),
    [cands],
  );
  useEffect(() => {
    if (!hasListening || audios !== null) return;
    void api(`/imports/jobs/${id}/audio`, packageAudioListSchema)
      .then((r) => setAudios(r.items))
      .catch(() => setAudios([]));
  }, [hasListening, audios, id]);

  const visible = useMemo(() => {
    const order = [...SCREEN_GROUPS, "unclassified"] as string[];
    const list = (cands ?? []).filter(
      (c) =>
        (filter === "all" || c.review_status === filter) &&
        (group === "all" || (group === "review" ? needsReview(c) : groupOf(c) === group)),
    );
    // Urut per section resmi (文字・語彙 → 文法 → 読解 → 聴解), di dalamnya urutan dokumen
    return list.some((c) => c.screening)
      ? [...list].sort((a, b) => order.indexOf(groupOf(a)) - order.indexOf(groupOf(b)) || a.sequence_no - b.sequence_no)
      : list;
  }, [cands, filter, group]);
  // Bacaan bersama: satu kartu per bacaan, soal-soalnya (yang terlihat di filter ini) di dalamnya
  const allPassages = useMemo(() => passagesOf(cands ?? []), [cands]);
  const byPassage = useMemo(() => {
    const m = new Map<string, Candidate[]>();
    for (const c of visible) {
      const pid = passageRecordOf(c);
      if (pid) m.set(pid, [...(m.get(pid) ?? []), c]);
    }
    for (const list of m.values()) list.sort((a, b) => (a.question_order ?? 1e6) - (b.question_order ?? 1e6) || a.sequence_no - b.sequence_no);
    return m;
  }, [visible]);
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
      if (r.approved) toast.success(tx("imx.approved_soal_disimpan_ke_question", { approved: r.approved }));
      r.skipped.forEach((s) => toast.warning(tx("imx.dilewati_reason", { reason: s.reason })));
      setSelected(new Set());
      await Promise.all([loadCandidates(), load()]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("imx.gagal_menyimpan"));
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
      toast.error(e instanceof Error ? e.message : tx("imx.gagal_menolak"));
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    runner.stop();
    try {
      runner.setJob(await api(`/imports/jobs/${id}/cancel`, jobSchema, { method: "POST" }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("imx.gagal_membatalkan"));
    }
  }

  if (!job) {
    return runner.error ? (
      <Alert variant="destructive">
        <AlertTitle>{tx("imx.tidak_bisa_membuka_proses_import")}</AlertTitle>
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
        title={tx("imx.review_hasil_import")}
        description={
          <span className="inline-flex items-center gap-1">
            <FileText className="size-4" /> {job.document_filename}
          </span>
        }
        actions={
          <Button variant="outline" asChild>
            <Link href="/import">
              <ArrowLeft /> {tx("imx.semua_dokumen")}
            </Link>
          </Button>
        }
      />

      <Card className="mb-4">
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={job.status === "failed" ? "destructive" : "secondary"}>{JOB_STATUS_LABEL[job.status]}</Badge>
            {job.engine === "rule" ? (
              <Badge variant="outline">{tx("imx.detektor_pola_teks_tanpa_ai")}</Badge>
            ) : (
              <Badge variant="outline">
                <Sparkles /> {job.llm_provider} {job.llm_model}
              </Badge>
            )}
            <span className="text-muted-foreground text-sm">
              {tx("imx.progressLine", { done: job.done_units, total: job.total_units, n: job.candidates })}
              {job.answer_key_found > 0 && tx("imx.keysRead", { n: job.answer_key_found })}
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
                        {tx("imx.rateWait", { n: runner.waitLeft })}
                        {job.error_message ? ` (${job.error_message})` : ""}.
                      </span>
                    ) : (
                      <span>{tx("imx.memproses_biarkan_halaman_ini_terbuka")}</span>
                    )}
                    <Button size="sm" variant="outline" onClick={runner.stop}>
                      <Pause /> {tx("imx.jeda")}
                    </Button>
                  </>
                ) : (
                  <Button size="sm" onClick={() => void run()}>
                    <Play /> {tx("imx.lanjutkan")}
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => void cancel()}>
                  <X /> {tx("imx.batalkan")}
                </Button>
              </div>
            </>
          )}
          {runner.error && <p className="text-destructive text-sm">{runner.error}</p>}
          {job.status === "failed" && job.error_message && (
            <Alert variant="destructive">
              <AlertTriangle />
              <AlertTitle>{tx("imx.proses_gagal")}</AlertTitle>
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
              <summary className="cursor-pointer">{tx("imx.bagian_yang_dilewati_atau_gagal")}</summary>
              <ul className="mt-2 space-y-1">
                {job.units
                  .filter((u) => u.status === "failed" || u.status === "skipped")
                  .map((u) => (
                    <li key={u.index}>
                      {tx("imx.halaman")} {u.pages.join(", ") || "-"}: {u.error ?? u.status}
                    </li>
                  ))}
              </ul>
            </details>
          )}
        </CardContent>
      </Card>

      {!active && (
        <ScreeningPanel
          job={job}
          onJob={(j) => {
            runner.setJob(j);
            if (ACTIVE_STATUSES.includes(j.status)) void run();
            else void loadCandidates();
          }}
        />
      )}

      {!active && job.candidates === 0 && job.status !== "failed" && (
        <Alert>
          <AlertTitle>{tx("imx.tidak_ada_soal_terdeteksi")}</AlertTitle>
          <AlertDescription>
            {tx("imx.dokumen_ini_tidak_memuat_pola")}
          </AlertDescription>
        </Alert>
      )}

      {reviewable && (
        <>
          <Alert className="mb-3" data-testid="save-guide">
            <AlertTitle>{tx("imx.simpan_soal_ke_question_bank")}</AlertTitle>
            <AlertDescription>
              <ol className="list-decimal space-y-0.5 pl-4">
                <li>{tx("imx.periksa_tiap_soal_perbaiki_teks")}</li>
                <li>
                  {tx("imx.step2")} <b>{tx("imx.saveToQb")}</b>.
                </li>
                <li>{tx("imx.soal_tersimpan_langsung_bisa_dipakai")}</li>
              </ol>
              {counts.approved > 0 && (
                <Button asChild size="sm" className="mt-2">
                  <Link href={`${QUESTION_BANK_HOME}?document=${job.document_id}`}>{tx("imx.viewSaved", { n: counts.approved })}</Link>
                </Button>
              )}
            </AlertDescription>
          </Alert>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {(["pending", "approved", "rejected", "all"] as Filter[]).map((f) => (
              <Button key={f} size="sm" variant={filter === f ? "default" : "outline"} onClick={() => setFilter(f)}>
                {{ pending: tx("imx.belum_direview"), approved: tx("imx.disimpan"), rejected: tx("imx.ditolak"), all: tx("imx.semua") }[f]} ({counts[f]})
              </Button>
            ))}
          </div>

          {cands && <GroupTabs cands={cands} value={group} onChange={setGroup} />}

          {filter === "pending" && selectable.length > 0 && (
            <Card className="bg-muted/40 mb-3">
              <CardContent className="flex flex-col gap-3 md:flex-row md:items-end">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={(e) => setSelected(e.target.checked ? new Set(selectable.map((c) => c.id)) : new Set())}
                  />
                  {tx("imx.selectAll", { n: selected.size })}
                </label>
                <div className="flex-1 space-y-1">
                  <Label htmlFor="tags" className="text-xs">
                    {tx("imx.tag_untuk_soal_yang_disimpan")}
                  </Label>
                  <Input id="tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder={tx("imx.mis_latihan_bab_3_buku")} />
                </div>
                <div className="flex gap-2">
                  <Button disabled={!selected.size || busy} onClick={() => void approve([...selected])}>
                    <Check /> {tx("imx.saveN", { n: selected.size })}
                  </Button>
                  <Button variant="outline" disabled={!selected.size || busy} onClick={() => void reject([...selected])}>
                    <X /> {tx("imx.tolak_terpilih")}
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {cands === null ? (
            <Skeleton className="h-64 w-full" />
          ) : visible.length === 0 ? (
            <p className="text-muted-foreground py-8 text-center text-sm">
              {filter === "pending" ? tx("imx.semua_kandidat_sudah_direview") : tx("imx.tidak_ada_kandidat_di_sini")}
            </p>
          ) : (
            <div className="space-y-3">
              {visible.map((c, i) => {
                const pid = passageRecordOf(c);
                const firstOfPassage = pid ? byPassage.get(pid)?.[0]?.id === c.id : false;
                if (pid && !firstOfPassage) return null;   // sudah tampil di kartu bacaannya
                const card = (x: Candidate, header?: ReactNode) => (
                  <CandidateCard
                    cand={x}
                    audios={audios}
                    busy={busy}
                    checked={selected.has(x.id)}
                    header={header}
                    inGroup={!!header}
                    onCheck={(on) =>
                      setSelected((s) => {
                        const n = new Set(s);
                        if (on) n.add(x.id);
                        else n.delete(x.id);
                        return n;
                      })
                    }
                    onApprove={() => void approve([x.id])}
                    onReject={() => void reject([x.id])}
                    onSaved={replace}
                  />
                );
                return (
                  <Fragment key={c.id}>
                    {c.screening && (i === 0 || groupOf(visible[i - 1]) !== groupOf(c)) && <GroupHeader group={groupOf(c)} />}
                    {pid && c.passage ? (
                      <PassageGroupCard
                        key={`${pid}-${c.passage.text.length}-${c.passage.review_status}`}
                        passage={c.passage}
                        cands={byPassage.get(pid) ?? [c]}
                        allPassages={allPassages}
                        renderQuestion={(x, header) => card(x, header)}
                        onChanged={() => Promise.all([loadCandidates(), load()]).then(() => undefined)}
                      />
                    ) : (
                      card(c)
                    )}
                  </Fragment>
                );
              })}
            </div>
          )}
        </>
      )}
    </CollectZone>
  );
}

function Highlight({ text, spans }: { text: string; spans: string[] }) {
  const { t: tx } = useI18n();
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
          <mark key={i} className="rounded bg-amber-200/70 px-0.5 dark:bg-amber-500/30" title={tx("imx.bagian_ini_kurang_yakin_terbaca")}>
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
  const { t: tx } = useI18n();
  if (value === null) return null;
  const pct = Math.round(value * 100);
  const tone = value >= 0.8 ? "bg-emerald-500" : value >= 0.5 ? "bg-amber-500" : "bg-red-500";
  const label = value >= 0.8 ? tx("imx.yakin") : value >= 0.5 ? tx("imx.cukup_yakin") : tx("imx.kurang_yakin");
  return (
    <span className="inline-flex items-center gap-1.5 text-xs" title={tx("imx.keyakinan_deteksi_pct", { pct })}>
      <span className="bg-muted h-1.5 w-14 overflow-hidden rounded-full">
        <span className={`block h-full ${tone}`} style={{ width: `${pct}%` }} />
      </span>
      {label} {pct}%
    </span>
  );
}

function CandidateCard({
  cand,
  audios,
  busy,
  checked,
  onCheck,
  onApprove,
  onReject,
  onSaved,
  header,
  inGroup = false,
}: {
  cand: Candidate;
  audios: PackageAudio[] | null;
  busy: boolean;
  checked: boolean;
  header?: ReactNode;
  inGroup?: boolean;
  onCheck: (on: boolean) => void;
  onApprove: () => void;
  onReject: () => void;
  onSaved: (c: Candidate) => void;
}) {
  const { t: tx } = useI18n();
  const [editing, setEditing] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const d = cand.data;
  const pending = cand.review_status === "pending";
  const spans = cand.uncertain_spans;
  const aiSuggested = cand.answer_source === "ai_suggested" && !d?.answer_confirmed;

  return (
    <Card className={cand.review_status === "rejected" ? "opacity-60" : undefined}>
      <CardContent className="space-y-3">
        {header}
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {pending && d && (
            <input type="checkbox" checked={checked} onChange={(e) => onCheck(e.target.checked)} aria-label={tx("imx.pilih_kandidat")} />
          )}
          <span className="font-medium">
            {cand.section ? `${cand.section} · ` : ""}No. {cand.number ?? cand.sequence_no}
          </span>
          {cand.page && <span className="text-muted-foreground">{tx("imx.pageN", { n: cand.page })}</span>}
          {d && <CategoryBadge category={d.category} />}
          <ConfidenceMeter value={cand.confidence} />
          {cand.edited && <Badge variant="outline">{tx("imx.diedit")}</Badge>}
          {cand.review_status === "approved" && <Badge>{tx("imx.disimpan")}</Badge>}
          {cand.review_status === "rejected" && <Badge variant="secondary">{tx("imx.ditolak")}</Badge>}
        </div>

        <CandidateScreeningInfo cand={cand} hidePassage={inGroup} />

        {cand.duplicate_question_id && pending && (
          <Alert>
            <Copy />
            <AlertTitle>{tx("imx.kemungkinan_duplikat")}</AlertTitle>
            <AlertDescription>
              {tx("imx.soal_yang_sama_persis_sudah")}{" "}
              <Link className="underline" href={adminQuestionPath(cand.duplicate_question_id)} target="_blank">
                {tx("imx.lihat_soal")}
              </Link>
            </AlertDescription>
          </Alert>
        )}

        {!d ? (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertTitle>{tx("imx.struktur_belum_lengkap")}</AlertTitle>
            <AlertDescription>{cand.invalid_reason}</AlertDescription>
          </Alert>
        ) : editing ? (
          <CandidateEditor
            cand={cand}
            data={d}
            shared={inGroup}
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
            {d.passage_ja && !inGroup && !cand.passage_record_id && (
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
                  {tx("imx.bukti")} {cand.answer_evidence}
                </span>
              )}
            </div>
            {aiSuggested && (
              <p className="text-xs text-violet-700 dark:text-violet-400">
                {tx("imx.jawaban_ini_tebakan_ai_bukan")}
              </p>
            )}
            {d.explanation && (
              <p className="text-muted-foreground text-sm whitespace-pre-wrap">
                <span className="font-medium">{tx("imx.penjelasan_dari_dokumen")}</span> {d.explanation}
              </p>
            )}
            <FigurePreview cand={cand} data={d} />
            {pending && <ListeningLink cand={cand} data={d} audios={audios} onSaved={onSaved} />}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {pending && d && !editing && (
            <>
              <Button size="sm" disabled={busy} onClick={onApprove}>
                <Check /> {tx("imx.simpan")}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                <Pencil /> {tx("imx.edit")}
              </Button>
            </>
          )}
          {pending && !editing && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={onReject}>
              <X /> {tx("imx.tolak")}
            </Button>
          )}
          {cand.question_id && (
            <Button size="sm" variant="outline" asChild>
              <Link href={adminQuestionPath(cand.question_id)}>{tx("imx.buka_di_question_bank")}</Link>
            </Button>
          )}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setShowSource((s) => !s)}>
            {showSource ? <ChevronUp /> : <ChevronDown />} {tx("imx.teks_asli")}
          </Button>
        </div>
        {showSource && (
          <pre lang="ja" className="bg-muted max-h-64 overflow-auto rounded-md p-3 text-xs whitespace-pre-wrap">
            <UnderlinedText text={cand.source_excerpt} />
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
  const { t: tx } = useI18n();
  const [failed, setFailed] = useState(false);
  const show = hasFigure(cand);
  if (!show && !data.figure_description) return null;
  return (
    <div className="space-y-2 rounded-md border border-dashed p-3" data-testid="figure-preview">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{tx("imx.gambar_soal")}</span>
        <Badge variant="outline" className="border-amber-400 text-amber-700">
          {tx("imx.lokasi_dan_penjelasan_dari_ai")}
        </Badge>
        {show && data.include_figure === false && <Badge variant="secondary">{tx("imx.tidak_disimpan")}</Badge>}
      </div>
      {show &&
        (failed ? (
          <p className="text-muted-foreground text-xs">{tx("imx.pratinjau_gambar_gagal_dibuat_dari")}</p>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- PNG dinamis dari API, bukan aset statis
          <img
            src={`/api/v1/imports/candidates/${cand.id}/figure`}
            alt={tx("imx.gambar_soal_no_sequence_no", { sequence_no: cand.number ?? cand.sequence_no })}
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
  shared = false,
  onCancel,
  onSaved,
}: {
  cand: Candidate;
  data: CandidateData;
  shared?: boolean;
  onCancel: () => void;
  onSaved: (c: Candidate) => void;
}) {
  const { t: tx } = useI18n();
  const [f, setF] = useState<CandidateData>(data);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof CandidateData>(k: K, v: CandidateData[K]) => setF((x) => ({ ...x, [k]: v }));

  async function save() {
    const opts = f.options.map((o) => o.trim());
    if (!f.stem_ja.trim()) return setErr(tx("imx.teks_soal_wajib_diisi"));
    if (opts.some((o) => !o)) return setErr(tx("imx.pilihan_jawaban_tidak_boleh_kosong"));
    if (new Set(opts).size !== opts.length) return setErr(tx("imx.pilihan_jawaban_tidak_boleh_ada"));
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
      toast.success(tx("imx.perubahan_disimpan"));
    } catch (e) {
      setErr(e instanceof Error ? e.message : tx("imx.gagal_menyimpan"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label>{tx("imx.kategori")}</Label>
          <NativeSelect value={f.category} onChange={(e) => set("category", e.target.value as CandidateData["category"])}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABEL[c].id}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1">
          <Label>{tx("imx.tipe_soal")}</Label>
          <NativeSelect value={f.question_type ?? ""} onChange={(e) => set("question_type", e.target.value || null)}>
            <option value="">{tx("imx.tidak_ditentukan")}</option>
            {QUESTION_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1">
          <Label>{tx("imx.kesulitan")}</Label>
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
        <Label>{tx("imx.instruksi")}</Label>
        <Input lang="ja" value={f.prompt_ja ?? ""} onChange={(e) => set("prompt_ja", e.target.value)} />
      </div>
      {shared || cand.passage_record_id ? (
        // Bacaan bersama tidak disalin ke soal: diedit sekali di kartu bacaan
        <p className="text-muted-foreground rounded-md border border-dashed p-2 text-xs" data-testid="shared-passage-hint">
          {tx("scr.pg.sharedHint")}
        </p>
      ) : (
        <div className="space-y-1">
          <Label>{tx("imx.bacaan_opsional")}</Label>
          <Textarea lang="ja" rows={3} value={f.passage_ja ?? ""} onChange={(e) => set("passage_ja", e.target.value)} />
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <div className="space-y-1">
          <Label>{tx("imx.teks_soal")}</Label>
          <Textarea lang="ja" rows={2} value={f.stem_ja} onChange={(e) => set("stem_ja", e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label>{tx("imx.kata_yang_digarisbawahi")}</Label>
          <Input lang="ja" value={f.target_text ?? ""} onChange={(e) => set("target_text", e.target.value)} />
        </div>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{tx("imx.pilihan_jawaban_pilih_bulatan_untuk")}</legend>
        {f.options.map((o, i) => (
          <div key={i} className="flex items-center gap-2">
            <input
              type="radio"
              name={`ans-${cand.id}`}
              checked={f.correct_position === i + 1}
              onChange={() => setF((x) => ({ ...x, correct_position: i + 1 }))}
              aria-label={tx("imx.jadikan_pilihan_i_1_kunci", { i_1: i + 1 })}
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
              {tx("imx.tambah_pilihan")}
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
              {tx("imx.hapus_pilihan_terakhir")}
            </Button>
          )}
          <Button size="sm" variant="ghost" type="button" onClick={() => setF((x) => ({ ...x, correct_position: null, answer_confirmed: false }))}>
            {tx("imx.kosongkan_kunci")}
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
          {tx("imx.saya_sudah_memeriksa_kunci_jawaban")}
        </span>
      </label>
      <div className="space-y-1">
        <Label>{tx("imx.penjelasan_opsional")}</Label>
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
              {tx("imx.simpan_potongan_gambar_soal_ke")}
            </label>
          )}
          <Label>{tx("imx.penjelasan_gambar")}</Label>
          <Textarea
            rows={3}
            value={f.figure_description ?? ""}
            onChange={(e) => set("figure_description", e.target.value)}
            placeholder={tx("imx.isi_gambar_misalnya_empat_pilihan")}
          />
          <p className="text-muted-foreground text-xs">
            {tx("imx.dibuat_ai_dari_halaman_dokumen")}
          </p>
        </div>
      )}
      {err && <p className="text-destructive text-sm">{err}</p>}
      <div className="flex gap-2">
        <Button size="sm" onClick={() => void save()} disabled={saving}>
          {saving && <Loader2 className="animate-spin" />} {tx("imx.simpan_perubahan")}
        </Button>
        <Button size="sm" variant="outline" onClick={onCancel}>
          {tx("imx.batal")}
        </Button>
      </div>
    </div>
  );
}
