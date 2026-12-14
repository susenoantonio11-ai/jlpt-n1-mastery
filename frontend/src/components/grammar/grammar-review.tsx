"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, ArrowLeft, CheckCheck, Loader2, Pencil, X } from "lucide-react";
import { z } from "zod";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/native-select";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/api";
import {
  ACTION_LABEL,
  approveOutSchema,
  candidateSchema,
  DUP_LABEL,
  emitGrammarChanged,
  grammarJobSchema,
  LEVEL_SOURCE_LABEL,
  LEVELS,
  type GrammarCandidate,
  type GrammarDraft,
  type GrammarJob,
} from "@/lib/grammar-schemas";
import { cn } from "@/lib/utils";
import { DraftEditor } from "./grammar-form";
import { HistoryBadge } from "./grammar-import";
import { tNow, useI18n } from "@/lib/i18n/auth-i18n";

const ACTIONS_FOR: Record<string, string[]> = {
  new: ["create", "skip"],
  duplicate_own: ["add_examples", "add_source", "update", "skip"],
  duplicate_system: ["add_examples", "add_source", "skip"],
};

export function GrammarImportReview() {
  const { t: tx } = useI18n();
  const { jobId } = useParams<{ jobId: string }>();
  const [job, setJob] = useState<GrammarJob | null>(null);
  const [cands, setCands] = useState<GrammarCandidate[] | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [actions, setActions] = useState<Record<string, string>>({});
  const [levelFilter, setLevelFilter] = useState<string>("all");
  const [editing, setEditing] = useState<GrammarCandidate | null>(null);
  const [draft, setDraft] = useState<GrammarDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadCands = useCallback(async () => {
    setCands(await api(`/grammar/imports/jobs/${jobId}/candidates`, z.array(candidateSchema)));
  }, [jobId]);

  useEffect(() => {
    let stop = false;
    (async () => {
      try {
        let j = await api(`/grammar/imports/jobs/${jobId}`, grammarJobSchema);
        setJob(j);
        // Job yang belum selesai (mis. tab sempat ditutup) dilanjutkan dari sini
        while (!stop && j.history_status === "processing") {
          if (j.retry_after_seconds) await new Promise((r) => setTimeout(r, j.retry_after_seconds! * 1000));
          j = await api(`/grammar/imports/jobs/${jobId}/step`, grammarJobSchema, { method: "POST" });
          setJob(j);
        }
        if (!stop) await loadCands();
      } catch (e) {
        setError(e instanceof Error ? e.message : tNow("gi.gagal_memuat"));
      }
    })();
    return () => {
      stop = true;
    };
  }, [jobId, loadCands]);

  const pending = useMemo(() => (cands ?? []).filter((c) => c.review_status === "pending"), [cands]);
  const shown = useMemo(
    () =>
      (cands ?? []).filter((c) =>
        levelFilter === "all" ? true : levelFilter === "review" ? c.level_needs_review : levelFilter === "none" ? c.level == null : c.level === Number(levelFilter),
      ),
    [cands, levelFilter],
  );
  const actionOf = (c: GrammarCandidate) => actions[c.id] ?? c.suggested_action;

  function replace(c: GrammarCandidate) {
    setCands((xs) => (xs ?? []).map((x) => (x.id === c.id ? c : x)));
  }

  async function setLevel(c: GrammarCandidate, level: number) {
    try {
      replace(await api(`/grammar/imports/candidates/${c.id}`, candidateSchema, { method: "PATCH", body: { level } }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("gi.gagal_mengubah_level"));
    }
  }

  async function saveEdit() {
    if (!editing || !draft) return;
    try {
      const body = { draft: { ...draft, examples: draft.examples.filter((x) => x.ja.trim()), similar: draft.similar.filter((x) => x.pattern.trim()) } };
      replace(await api(`/grammar/imports/candidates/${editing.id}`, candidateSchema, { method: "PATCH", body }));
      setEditing(null);
      toast.success(tx("gi.kandidat_diperbarui"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("gi.gagal_menyimpan"));
    }
  }

  async function approve(ids: string[]) {
    if (!ids.length) return;
    setBusy(true);
    try {
      const r = await api("/grammar/imports/approve", approveOutSchema, {
        method: "POST",
        body: { items: ids.map((id) => ({ id, action: actions[id] ?? (cands ?? []).find((c) => c.id === id)?.suggested_action })) },
      });
      const parts = [
        r.created && tx("gi.created_pola_baru", { created: r.created }),
        r.updated && tx("gi.updated_diupdate", { updated: r.updated }),
        r.examples_added && tx("gi.examples_added_contoh_ditambahkan", { examples_added: r.examples_added }),
        r.sources_added && tx("gi.sources_added_sumber_ditambahkan", { sources_added: r.sources_added }),
      ].filter(Boolean);
      if (parts.length) toast.success(tx("gi.masuk_ke_grammar_library_parts", { parts: parts.join(", ") }));
      r.skipped.forEach((s) => toast.warning(s.reason));
      setSel(new Set());
      emitGrammarChanged();
      await loadCands();
      setJob(await api(`/grammar/imports/jobs/${jobId}`, grammarJobSchema));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("gi.gagal_mengimport"));
    } finally {
      setBusy(false);
    }
  }

  async function reject(ids: string[]) {
    if (!ids.length) return;
    setBusy(true);
    try {
      await api("/grammar/imports/reject", null, { method: "POST", body: { ids } });
      setSel(new Set());
      await loadCands();
      setJob(await api(`/grammar/imports/jobs/${jobId}`, grammarJobSchema));
    } finally {
      setBusy(false);
    }
  }

  const shownPending = shown.filter((c) => c.review_status === "pending");
  const allSel = shownPending.length > 0 && shownPending.every((c) => sel.has(c.id));

  return (
    <>
      <PageHeader
        title={tx("gi.review_import_grammar")}
        description={job ? job.document_filename : tx("gi.memuat")}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/grammar/import">
              <ArrowLeft /> {tx("gi.riwayat_import")}
            </Link>
          </Button>
        }
      />
      {error && <p className="text-destructive mb-3 text-sm">{error}</p>}
      {job && (
        <Card className="mb-4 py-3">
          <CardContent className="space-y-2 px-4 text-sm">
            <div className="flex flex-wrap items-center gap-3">
              <HistoryBadge s={job.history_status} />
              <span>
                {job.extracted} {tx("gi.terdeteksi")} {job.approved} {tx("gi.disetujui")} {job.imported} {tx("gi.pola_baru")} {job.rejected} {tx("gi.ditolak")} {job.pending} {tx("gi.menunggu")}
              </span>
              <span className="text-muted-foreground text-xs">
                {tx("gi.mesin")} {job.engine === "ai" ? `AI ${job.llm_model ?? ""}` : tx("gi.aturan_teks_tanpa_ai")}
              </span>
            </div>
            {job.history_status === "processing" && (
              <div className="space-y-1">
                <Progress value={job.progress_pct} />
                <p className="text-muted-foreground text-xs">
                  {job.status === "enriching" ? tx("gi.melengkapi_isi_pola_dengan_ai") : tx("gi.membaca_dokumen_dan_mendeteksi_pola")} ({job.done_units}/{job.total_units} {tx("gi.bagian")}
                </p>
              </div>
            )}
            {[...job.warnings, ...job.errors].map((w, i) => (
              <p key={i} className="text-xs text-amber-700">
                {w}
              </p>
            ))}
            {job.ignored_examples.length > 0 && (
              <details className="text-xs">
                <summary className="cursor-pointer">{tx("gi.contoh_teks_yang_dianggap_bukan")}{job.ignored_examples.length})</summary>
                <ul className="mt-1 flex flex-wrap gap-1" data-testid="ignored-list">
                  {job.ignored_examples.map((x, i) => (
                    <li key={i}>
                      <Badge variant="outline" lang="ja">
                        {x.kind}: {x.text}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <p className="text-muted-foreground text-xs">
              {tx("gi.level_jlpt_di_sini_perkiraan")}
            </p>
          </CardContent>
        </Card>
      )}

      {cands === null ? (
        <Skeleton className="h-64 w-full" />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1" role="tablist" aria-label={tx("gi.filter_level")}>
              {[["all", tx("gi.semua")], ...LEVELS.map((n) => [String(n), `N${n}`]), ["review", tx("gi.needs_review")], ["none", tx("gi.tanpa_level")]].map(([v, l]) => (
                <Button key={v} size="sm" variant={levelFilter === v ? "default" : "outline"} onClick={() => setLevelFilter(v)} data-testid={`review-filter-${v}`}>
                  {l} ({(cands ?? []).filter((c) => (v === "all" ? true : v === "review" ? c.level_needs_review : v === "none" ? c.level == null : c.level === Number(v))).length})
                </Button>
              ))}
            </div>
            <div className="ml-auto flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={busy || !sel.size} onClick={() => void reject([...sel])}>
                <X /> {tx("gi.tolak_terpilih")}
              </Button>
              <Button size="sm" variant="secondary" disabled={busy || !sel.size} onClick={() => void approve([...sel])} data-testid="import-selected">
                {busy && <Loader2 className="animate-spin" />} {tx("gi.import_terpilih")}{sel.size})
              </Button>
              <Button size="sm" disabled={busy || !pending.length} onClick={() => void approve(pending.map((c) => c.id))} data-testid="approve-all">
                <CheckCheck /> {tx("gi.approve_semua")}{pending.length})
              </Button>
            </div>
          </div>
          <Card className="py-0">
            <CardContent className="overflow-x-auto px-0">
              <Table data-testid="review-table">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-8">
                      <input
                        type="checkbox"
                        aria-label={tx("gi.pilih_semua")}
                        checked={allSel}
                        onChange={(e) => setSel(e.target.checked ? new Set(shownPending.map((c) => c.id)) : new Set())}
                      />
                    </TableHead>
                    <TableHead>{tx("gi.pola")}</TableHead>
                    <TableHead>{tx("gi.hiragana")}</TableHead>
                    <TableHead>{tx("gi.level")}</TableHead>
                    <TableHead>{tx("gi.arti_id")}</TableHead>
                    <TableHead>{tx("gi.meaning_en")}</TableHead>
                    <TableHead>{tx("gi.confidence")}</TableHead>
                    <TableHead>{tx("gi.duplikat")}</TableHead>
                    <TableHead>{tx("gi.aksi")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((c) => {
                    const done = c.review_status !== "pending";
                    return (
                      <TableRow key={c.id} className={cn(done && "opacity-60")} data-testid="candidate-row" data-pattern={c.draft.pattern}>
                        <TableCell>
                          <input
                            type="checkbox"
                            aria-label={tx("gi.pilih_pattern", { pattern: c.draft.pattern })}
                            disabled={done}
                            checked={sel.has(c.id)}
                            onChange={(e) =>
                              setSel((s) => {
                                const n = new Set(s);
                                if (e.target.checked) n.add(c.id);
                                else n.delete(c.id);
                                return n;
                              })
                            }
                          />
                        </TableCell>
                        <TableCell>
                          <span lang="ja" className="font-medium whitespace-nowrap">
                            {c.draft.pattern}
                          </span>
                          <span className="text-muted-foreground block text-xs">
                            {c.pages.length ? tx("gi.hal_pages", { pages: c.pages.join(", ") }) : c.page ? tx("gi.hal_page", { page: c.page }) : ""} {c.section ?? ""}
                          </span>
                          {c.edited && <Badge variant="secondary" className="text-[10px]">{tx("gi.diedit")}</Badge>}
                        </TableCell>
                        <TableCell lang="ja" className="text-sm">
                          {c.draft.reading}
                        </TableCell>
                        <TableCell>
                          <NativeSelect
                            value={c.level ?? ""}
                            disabled={done}
                            onChange={(e) => void setLevel(c, Number(e.target.value))}
                            className="h-8 w-20"
                            aria-label={tx("gi.level_pattern", { pattern: c.draft.pattern })}
                            data-testid="candidate-level"
                          >
                            {c.level == null && <option value="">?</option>}
                            {LEVELS.map((n) => (
                              <option key={n} value={n}>
                                N{n}
                              </option>
                            ))}
                          </NativeSelect>
                          <span className="text-muted-foreground mt-1 block text-[10px]" title={c.level_note ?? ""}>
                            {c.level_source ? LEVEL_SOURCE_LABEL[c.level_source] : tx("gi.belum_ada")}
                          </span>
                          {c.level_needs_review && (
                            <Badge variant="outline" className="border-amber-400 text-[10px] text-amber-700" title={c.level_note ?? ""} data-testid="needs-review">
                              <AlertTriangle className="size-3" /> {tx("gi.needs_review")}
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="max-w-48 text-sm">{c.draft.meaning_id || <span className="text-muted-foreground">—</span>}</TableCell>
                        <TableCell className="max-w-48 text-sm">{c.draft.meaning_en || <span className="text-muted-foreground">—</span>}</TableCell>
                        <TableCell className="text-xs whitespace-nowrap">
                          <div>{tx("gi.pola2")} {c.confidence != null ? `${Math.round(c.confidence * 100)}%` : "-"}</div>
                          <div>{tx("gi.level2")} {c.level_confidence != null ? `${Math.round(c.level_confidence * 100)}%` : "-"}</div>
                        </TableCell>
                        <TableCell className="text-xs">
                          <Badge variant={c.duplicate_status === "new" ? "outline" : "secondary"} data-testid="dup-status">
                            {DUP_LABEL[c.duplicate_status]}
                          </Badge>
                          {c.duplicate_pattern && (
                            <span lang="ja" className="text-muted-foreground block">
                              {c.duplicate_pattern}
                            </span>
                          )}
                        </TableCell>
                        <TableCell>
                          {done ? (
                            <Badge variant={c.review_status === "approved" ? "default" : "outline"}>
                              {c.review_status === "approved" ? tx("gi.disimpan_action", { action: ACTION_LABEL[c.action ?? ""] ?? "" }) : tx("gi.ditolak2")}
                            </Badge>
                          ) : (
                            <div className="flex items-center gap-1">
                              <NativeSelect
                                value={actionOf(c)}
                                onChange={(e) => setActions((a) => ({ ...a, [c.id]: e.target.value }))}
                                className="h-8 w-36"
                                aria-label={tx("gi.aksi_pattern", { pattern: c.draft.pattern })}
                              >
                                {ACTIONS_FOR[c.duplicate_status].map((a) => (
                                  <option key={a} value={a}>
                                    {ACTION_LABEL[a]}
                                  </option>
                                ))}
                              </NativeSelect>
                              <Button
                                size="icon"
                                variant="ghost"
                                className="size-8"
                                aria-label={tx("gi.edit_pattern", { pattern: c.draft.pattern })}
                                data-testid="candidate-edit"
                                onClick={() => {
                                  setEditing(c);
                                  setDraft(c.draft);
                                }}
                              >
                                <Pencil />
                              </Button>
                              <Button size="icon" variant="ghost" className="size-8" aria-label={tx("gi.tolak_pattern", { pattern: c.draft.pattern })} onClick={() => void reject([c.id])}>
                                <X />
                              </Button>
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {!shown.length && (
                    <TableRow>
                      <TableCell colSpan={9} className="text-muted-foreground py-8 text-center text-sm">
                        {tx("gi.tidak_ada_kandidat_di_filter")}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
          {job && job.approved > 0 && (
            <p className="mt-3 text-sm">
              {tx("gi.sudah_masuk_library")}{" "}
              <Link className="underline" href="/grammar" data-testid="go-library">
                {tx("gi.lihat_di_grammar_library")}
              </Link>
            </p>
          )}
        </>
      )}

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          {editing && draft && (
            <>
              <DialogHeader>
                <DialogTitle lang="ja">{tx("gi.edit")} {editing.draft.pattern}</DialogTitle>
                <DialogDescription>{tx("gi.label_asal_menunjukkan_mana_yang")}</DialogDescription>
              </DialogHeader>
              <div className="bg-muted/50 rounded-md p-3 text-xs">
                <p className="font-medium">{tx("gi.dari_dokumen")}{editing.page ? tx("gi.hal_page2", { page: editing.page }) : ""}:</p>
                <p lang="ja" className="mt-1 line-clamp-6 whitespace-pre-wrap">
                  {editing.source_excerpt}
                </p>
                {editing.from_document.meaning && <p className="mt-1">{tx("gi.arti_di_dokumen")} {editing.from_document.meaning}</p>}
              </div>
              <DraftEditor draft={draft} onChange={setDraft} origins={editing.field_origin} />
              <DialogFooter>
                <Button variant="ghost" onClick={() => setEditing(null)}>
                  {tx("gi.batal")}
                </Button>
                <Button onClick={() => void saveEdit()} data-testid="candidate-save">
                  {tx("gi.simpan")}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
