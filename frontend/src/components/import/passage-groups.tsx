"use client";

import { type ReactNode, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Combine,
  Loader2,
  Pencil,
  Scissors,
  Unlink,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import type { Candidate, SharedPassage } from "@/lib/import-schemas";
import { type AuthKey, useI18n } from "@/lib/i18n/auth-i18n";
import { UnderlinedText } from "@/components/import/screening";

const PASSAGE_FLAGS = new Set([
  "passage_boundary_uncertain",
  "question_grouping_uncertain",
  "passage_text_incomplete",
  "possible_duplicate_passage",
  "question_without_passage",
  "reading_section_conflict",
]);

/** Bacaan bersama tersimpan (record) untuk satu kandidat, atau null untuk kandidat tanpa bacaan / job lama. */
export function passageRecordOf(c: Candidate): string | null {
  return c.passage_record_id ?? c.passage?.record_id ?? null;
}

/** Semua bacaan unik di daftar kandidat, urut sesuai dokumen. */
export function passagesOf(cands: Candidate[]): SharedPassage[] {
  const seen = new Map<string, SharedPassage>();
  for (const c of cands) {
    const id = passageRecordOf(c);
    if (id && c.passage && !seen.has(id)) seen.set(id, c.passage);
  }
  return [...seen.values()].sort(
    (a, b) => (a.passage_order ?? 1e6) - (b.passage_order ?? 1e6) || (a.page_start ?? 1e6) - (b.page_start ?? 1e6),
  );
}

function pageLabel(t: (k: AuthKey, v?: Record<string, string | number>) => string, p: SharedPassage) {
  const a = p.page_start ?? p.page;
  const b = p.page_end ?? a;
  if (a == null) return null;
  return a === b ? t("scr.pg.page", { a }) : t("scr.pg.pages", { a, b: b ?? a });
}

/**
 * Satu kartu per bacaan 読解: teks bacaan tampil SEKALI, soal 1..N (jumlah dinamis) di dalamnya.
 * Edit bacaan berlaku ke semua soal; edit soal hanya ke soal itu (memakai kartu soal yang sudah ada).
 * Link/unlink, reorder, split, merge memanggil API admin dan tercatat di audit.
 */
export function PassageGroupCard({
  passage,
  cands,
  allPassages,
  renderQuestion,
  onChanged,
}: {
  passage: SharedPassage;
  cands: Candidate[];
  allPassages: SharedPassage[];
  renderQuestion: (c: Candidate, header: ReactNode) => ReactNode;
  onChanged: () => Promise<void> | void;
}) {
  const { t } = useI18n();
  const pid = passage.record_id!;
  const [showText, setShowText] = useState(true);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(passage.text);
  const [busy, setBusy] = useState(false);
  const [splitFrom, setSplitFrom] = useState<number | null>(null);
  const [mergeOpen, setMergeOpen] = useState(false);
  const order = useMemo(() => passage.question_ids ?? cands.map((c) => c.id), [passage.question_ids, cands]);
  const reviewed = passage.review_status === "reviewed";
  const flags = (passage.review_flags ?? []).filter((f) => PASSAGE_FLAGS.has(f));
  const others = allPassages.filter((p) => p.record_id && p.record_id !== pid);
  const idx = allPassages.findIndex((p) => p.record_id === pid);
  const next = idx >= 0 ? allPassages[idx + 1] : undefined;
  const pages = pageLabel(t, passage);

  async function call(path: string, body?: unknown, method = "POST") {
    setBusy(true);
    try {
      await api(path, null, { method, body });
      toast.success(t("scr.pg.saved"));
      await onChanged();
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function move(cid: string, dir: -1 | 1) {
    const i = order.indexOf(cid);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= order.length) return;
    const ids = [...order];
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await call(`/imports/passages/${pid}/reorder`, { candidate_ids: ids });
  }

  const refs = (passage.source_refs ?? [])
    .map((r) => [r.page != null ? `p.${r.page}` : null, r.line != null ? `#${String(r.line)}` : null].filter(Boolean).join(" "))
    .filter(Boolean)
    .slice(0, 8)
    .join(", ");

  return (
    <Card className="border-primary/30" data-testid="passage-group" data-passage={passage.id}>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <BookOpen className="text-primary size-4" />
          <span className="font-medium">{t("scr.pg.title", { id: passage.id })}</span>
          {passage.passage_order != null && (
            <span className="text-muted-foreground">{t("scr.pg.order", { n: passage.passage_order })}</span>
          )}
          {pages && <span className="text-muted-foreground">{pages}</span>}
          {passage.jlpt_level != null && <Badge variant="outline">N{passage.jlpt_level}</Badge>}
          {passage.role && <Badge variant="outline">{t(`scr.passageRole.${passage.role}` as AuthKey)}</Badge>}
          <Badge variant="secondary">{t("scr.pg.questions", { n: order.length })}</Badge>
          {reviewed ? (
            <Badge className="bg-emerald-600 text-white">
              <CheckCircle2 /> {t("scr.pg.reviewed")}
            </Badge>
          ) : (
            <Badge variant="outline" className="border-amber-500 text-amber-700 dark:text-amber-400">
              {t("scr.pg.needs_review")}
            </Badge>
          )}
          {passage.text_edited && <Badge variant="outline">{t("scr.pg.edited")}</Badge>}
        </div>

        {flags.length > 0 && (
          <ul className="space-y-0.5 rounded-md border border-amber-500/40 bg-amber-500/5 p-2 text-xs" data-testid="passage-flags">
            {flags.map((f) => (
              <li key={f}>
                <AlertTriangle className="mr-1 inline size-3 text-amber-600" />
                {t(`scr.flag.${f}` as AuthKey)}
              </li>
            ))}
          </ul>
        )}

        <div className="rounded-md border">
          <button
            type="button"
            className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs"
            onClick={() => setShowText((o) => !o)}
          >
            <span className="text-muted-foreground">
              {t("scr.pg.source")}: {passage.origin ? t(`scr.pg.origin.${passage.origin}` as AuthKey) : "-"}
              {pages ? ` · ${pages}` : ""}
              {passage.ocr_confidence != null ? ` · ${t("scr.pg.ocr", { pct: Math.round(passage.ocr_confidence * 100) })}` : ""}
              {refs ? ` · ${t("scr.pg.refs", { refs })}` : ""}
            </span>
            {showText ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
          </button>
          {showText &&
            (editing ? (
              <div className="space-y-2 border-t p-3">
                <Textarea lang="ja" rows={12} value={draft} onChange={(e) => setDraft(e.target.value)} data-testid="passage-editor" />
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    disabled={busy || !draft.trim()}
                    onClick={async () => {
                      if (await call(`/imports/passages/${pid}`, { text: draft }, "PATCH")) setEditing(false);
                    }}
                  >
                    {busy && <Loader2 className="animate-spin" />} {t("scr.pg.save")}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => (setEditing(false), setDraft(passage.text))}>
                    {t("scr.pg.cancel")}
                  </Button>
                </div>
              </div>
            ) : (
              <div
                lang="ja"
                className="bg-muted/40 max-h-96 overflow-auto border-t p-3 text-sm leading-relaxed whitespace-pre-wrap"
                data-testid="passage-text"
              >
                <UnderlinedText text={passage.text} />
              </div>
            ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!editing && (
            <Button size="sm" variant="outline" onClick={() => (setDraft(passage.text), setEditing(true), setShowText(true))}>
              <Pencil /> {t("scr.pg.edit")}
            </Button>
          )}
          {reviewed ? (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void call(`/imports/passages/${pid}`, { review_status: "needs_review" }, "PATCH")}>
              {t("scr.pg.reopen")}
            </Button>
          ) : (
            <Button size="sm" disabled={busy || editing} onClick={() => void call(`/imports/passages/${pid}`, { review_status: "reviewed" }, "PATCH")}>
              <CheckCircle2 /> {t("scr.pg.markReviewed")}
            </Button>
          )}
          {next?.record_id && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setMergeOpen(true)}>
              <Combine /> {t("scr.pg.mergeNext")}
            </Button>
          )}
          {!reviewed && <span className="text-muted-foreground text-xs">{t("scr.pg.guard")}</span>}
        </div>

        <ol className="space-y-3 border-l-2 pl-3">
          {cands.map((c) => {
            const pos = order.indexOf(c.id);
            const pending = c.review_status === "pending";
            const header = (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <Badge variant="secondary">{t("scr.pg.questionN", { n: c.question_order ?? pos + 1 })}</Badge>
                {pending && (
                  <>
                    <Button size="icon" variant="ghost" className="size-7" disabled={busy || pos <= 0} title={t("scr.pg.up")} aria-label={t("scr.pg.up")} onClick={() => void move(c.id, -1)}>
                      <ArrowUp />
                    </Button>
                    <Button size="icon" variant="ghost" className="size-7" disabled={busy || pos < 0 || pos >= order.length - 1} title={t("scr.pg.down")} aria-label={t("scr.pg.down")} onClick={() => void move(c.id, 1)}>
                      <ArrowDown />
                    </Button>
                    {others.length > 0 && (
                      <NativeSelect
                        className="h-7 w-auto text-xs"
                        value=""
                        disabled={busy}
                        aria-label={t("scr.pg.moveTo")}
                        onChange={(e) => e.target.value && void call(`/imports/passages/${e.target.value}/link`, { candidate_ids: [c.id] })}
                      >
                        <option value="">{t("scr.pg.moveTo")}</option>
                        {others.map((p) => (
                          <option key={p.record_id} value={p.record_id}>
                            {t("scr.pg.title", { id: p.id })} {pageLabel(t, p) ?? ""}
                          </option>
                        ))}
                      </NativeSelect>
                    )}
                    <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={busy} onClick={() => void call(`/imports/passages/${pid}/unlink`, { candidate_ids: [c.id] })}>
                      <Unlink /> {t("scr.pg.unlink")}
                    </Button>
                    {pos > 0 && (
                      <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={busy} onClick={() => setSplitFrom(pos)}>
                        <Scissors /> {t("scr.pg.splitHere")}
                      </Button>
                    )}
                  </>
                )}
              </div>
            );
            return <li key={c.id}>{renderQuestion(c, header)}</li>;
          })}
        </ol>
      </CardContent>

      {splitFrom !== null && (
        <SplitDialog
          passage={passage}
          from={splitFrom + 1}
          to={order.length}
          busy={busy}
          onClose={() => setSplitFrom(null)}
          onConfirm={async (cut) => {
            const ok = await call(`/imports/passages/${pid}/split`, {
              candidate_ids: order.slice(splitFrom),
              split_at: cut,
              confirm: true,
            });
            if (ok) setSplitFrom(null);
          }}
        />
      )}
      <Dialog open={mergeOpen} onOpenChange={setMergeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("scr.pg.mergeTitle")}</DialogTitle>
            <DialogDescription>{t("scr.pg.mergeDesc", { a: passage.id, b: next?.id ?? "" })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMergeOpen(false)}>
              {t("scr.pg.cancel")}
            </Button>
            <Button
              disabled={busy || !next?.record_id}
              onClick={async () => {
                if (await call("/imports/passages/merge", { passage_ids: [pid, next!.record_id], confirm: true })) setMergeOpen(false);
              }}
            >
              {busy && <Loader2 className="animate-spin" />} {t("scr.pg.confirmMerge")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function SplitDialog({
  passage,
  from,
  to,
  busy,
  onClose,
  onConfirm,
}: {
  passage: SharedPassage;
  from: number;
  to: number;
  busy: boolean;
  onClose: () => void;
  onConfirm: (cut: number | null) => void;
}) {
  const { t } = useI18n();
  const [cut, setCut] = useState<number | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const pick = () => {
    const pos = ref.current?.selectionStart ?? 0;
    setCut(pos > 0 && pos < passage.text.length ? pos : null);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("scr.pg.splitTitle")}</DialogTitle>
          <DialogDescription>{t("scr.pg.splitDesc", { from, to })}</DialogDescription>
        </DialogHeader>
        <Textarea ref={ref} lang="ja" rows={10} readOnly value={passage.text} onClick={pick} onKeyUp={pick} data-testid="split-text" />
        <p className="text-muted-foreground text-xs">{cut ? t("scr.pg.splitCutAt", { n: cut }) : t("scr.pg.splitNoCut")}</p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("scr.pg.cancel")}
          </Button>
          <Button disabled={busy} onClick={() => onConfirm(cut)}>
            {busy && <Loader2 className="animate-spin" />} {t("scr.pg.confirmSplit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
