"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ExternalLink,
  FileText,
  Headphones,
  Loader2,
  RotateCcw,
  Save,
  TriangleAlert,
  XCircle,
} from "lucide-react";
import { AudioPlayer } from "@/components/media/audio-player";
import { QuestionBody } from "@/components/practice/session-player";
import { AnswerOriginBadge, CategoryBadge } from "@/components/questions/badges";
import { FuriganaText, tokenArrayFrom } from "@/components/questions/japanese-text";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import { I18nProvider, useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";
import {
  fmtDuration,
  materialDetailSchema,
  materialSchema,
  materialSessionSchema,
  type MaterialDetail,
  type MaterialView,
} from "@/lib/learning-material-schemas";
import { mediaUrl } from "@/lib/media-schemas";
import { sessionSchema, type PracticeSession, type SessionItem } from "@/lib/practice-schemas";
import { cn } from "@/lib/utils";
import { learnerQuestionPath } from "@/lib/question-links";

const k = (s: string) => s as I18nKey;
type Tab = "transcript" | "translation" | "explanation" | "vocabulary";

/**
 * Learning Workspace: dibuka dari tombol Start Learning di Learning Center (/practice/materials/[id]).
 * - quiz: soal materi lewat mesin sesi Practice yang sama (POST /practice/sessions/{id}/answers), memakai
 *   QuestionBody dan komponen Question Bank (badge, furigana, audio). Sesi berjalan dilanjutkan (resume).
 * - reader: teks halaman hasil ekstraksi Document Import + tautan file asli. Bukan form soal kosong.
 * - transcript: audio/video Media Library per bagian + transkrip.
 * Progres (posisi) dan catatan disimpan di learning_materials lewat PATCH /learning-materials/{id}.
 */
export function LearningWorkspace() {
  return (
    <I18nProvider>
      <WorkspaceInner />
    </I18nProvider>
  );
}

function WorkspaceInner() {
  const { t } = useI18n();
  const { id } = useParams<{ id: string }>();
  const aiKeys = useSearchParams().get("ai_keys") === "1";
  const [m, setM] = useState<MaterialDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<MaterialView | null>(null);

  useEffect(() => {
    api(`/learning-materials/${id}${aiKeys ? "?include_unverified_keys=true" : ""}`, materialDetailSchema)
      .then((d) => {
        setM(d);
        const saved = d.progress.view as MaterialView | undefined;
        setView(saved && d.views.includes(saved) ? saved : (d.views[0] ?? null));
      })
      .catch((e) => setError(e instanceof Error ? e.message : t("lw.loadError")));
  }, [id, aiKeys, t]);

  return (
    <div className="manabi-glass manabi-omatsuri manabi-practice relative pb-8" data-testid="learning-workspace">
      <SceneBackdrop theme="momiji" />
      <header className="pt-6 pb-4 sm:pt-10">
        <div className="pc-hero-glow w-fit max-w-full min-w-0">
          <h1 className="font-serif text-3xl leading-tight font-semibold text-[var(--pc-title)] sm:text-[40px]">{t("lw.title")}</h1>
          {m && (
            <p className="mt-1 text-sm text-[var(--pc-text)]" data-testid="lw-subtitle">
              {m.jlpt_level ? t("lw.level", { n: m.jlpt_level }) : t("lw.noLevel")} • <span lang="ja">{t("lw.material", { title: m.title })}</span>
            </p>
          )}
        </div>
      </header>

      {error ? (
        <NotReady title={t("lw.loadError")} reason={error} />
      ) : !m || (m.status === "ready" && !view) ? (
        <Skeleton className="h-96 w-full rounded-2xl" />
      ) : m.status !== "ready" || !view ? (
        <NotReady title={t("lw.notReadyTitle")} reason={m.status_reason} source={m.owned ? m.source : undefined} />
      ) : (
        <>
          {m.views.length > 1 && (
            <div className="mb-3 flex gap-2" role="tablist" aria-label={t("lw.contents")}>
              {m.views.map((v) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={view === v}
                  onClick={() => setView(v)}
                  className="pc-tile px-4 py-1.5 text-sm font-semibold text-[var(--pc-title)] aria-selected:border-[var(--pc-selected-border)] aria-selected:bg-[var(--pc-selected-bg)] aria-selected:text-[var(--pc-accent)]"
                >
                  {t(k(`lw.view_${v}`))}
                </button>
              ))}
            </div>
          )}
          {view === "quiz" ? (
            <QuizView key="quiz" m={m} aiKeys={aiKeys} />
          ) : view === "reader" ? (
            <ReaderView key="reader" m={m} />
          ) : (
            <TranscriptView key="transcript" m={m} />
          )}
        </>
      )}
    </div>
  );
}

function NotReady({ title, reason, source }: { title: string; reason: string | null; source?: "document" | "media" }) {
  const { t } = useI18n();
  return (
    <div className="pc-card max-w-2xl p-5" role="alert" data-testid="lw-not-ready">
      <p className="flex items-center gap-2 font-bold text-[var(--pc-accent)]">
        <TriangleAlert className="size-5" aria-hidden /> {title}
      </p>
      {reason && <p className="mt-1 text-sm text-[var(--pc-text)]">{reason}</p>}
      <div className="mt-4 flex flex-wrap gap-3 text-sm">
        <BackLink />
        {source && (
          <Link href={source === "document" ? "/import" : "/resources/content-studio/files"} className="font-semibold text-[var(--pc-accent)] underline-offset-2 hover:underline">
            {t("lw.manage", { source: t(k(`lm.source_${source}`)) })}
          </Link>
        )}
      </div>
    </div>
  );
}

function BackLink() {
  const { t } = useI18n();
  return (
    <Link href="/practice" className="inline-flex items-center gap-1.5 font-semibold text-[var(--pc-accent)]" data-testid="lw-back">
      <ArrowLeft className="size-4" aria-hidden /> {t("lw.back")}
    </Link>
  );
}

/** Simpan posisi + catatan ke materi. Posisi tersimpan otomatis saat pindah, tombol Simpan menyimpan keduanya. */
function useMaterialState(m: MaterialDetail, view: MaterialView, total: number) {
  const { t } = useI18n();
  const [notes, setNotes] = useState(m.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [savedNotes, setSavedNotes] = useState(m.notes ?? "");

  const save = useCallback(
    async (position: number, opts: { notes?: boolean; toast?: boolean } = {}) => {
      const body: Record<string, unknown> = { progress: { view, position, total } };
      if (opts.notes) body.notes = notes;
      setSaving(!!opts.toast);
      try {
        await api(`/learning-materials/${m.id}`, materialSchema, { method: "PATCH", body });
        if (opts.notes) setSavedNotes(notes);
        if (opts.toast) toast.success(t("lw.saved"));
      } catch {
        if (opts.toast) toast.error(t("lw.saveError"));
      } finally {
        setSaving(false);
      }
    },
    [m.id, view, total, notes, t],
  );
  return { notes, setNotes, saving, save, notesDirty: notes !== savedNotes };
}

function Shell({
  m,
  pos,
  total,
  progressLabel,
  saving,
  onSave,
  nav,
  center,
  panel,
}: {
  m: MaterialDetail;
  pos: number;
  total: number;
  progressLabel?: string;
  saving: boolean;
  onSave: () => void;
  nav: React.ReactNode;
  center: React.ReactNode;
  panel: React.ReactNode;
}) {
  const { t } = useI18n();
  const pct = total ? Math.round(((pos + 1) / total) * 100) : 0;
  return (
    <>
      <div className="pc-card mb-4 flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <BackLink />
        <div className="flex min-w-40 flex-1 items-center gap-3 sm:max-w-sm" data-testid="lw-progress">
          <span className="text-sm font-bold whitespace-nowrap text-[var(--pc-title)]">
            {t("lw.progress")} {String(Math.min(pos + 1, total)).padStart(2, "0")} / {String(total).padStart(2, "0")}
          </span>
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--pc-track)]" aria-hidden>
            <span className="vk-red block h-full rounded-full" style={{ width: `${pct}%` }} />
          </span>
          {progressLabel && <span className="text-xs whitespace-nowrap text-[var(--pc-muted)]">{progressLabel}</span>}
        </div>
        <button
          type="button"
          onClick={onSave}
          disabled={saving}
          data-testid="lw-save"
          className="inline-flex items-center gap-1.5 rounded-full bg-[var(--pc-tag-bg)] px-4 py-1.5 text-sm font-semibold text-[var(--pc-accent)] hover:brightness-95 disabled:opacity-60"
        >
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} {t("lw.save")}
        </button>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_minmax(0,19rem)]">
        <nav aria-label={t("lw.contents")} className="pc-card h-fit p-3 lg:sticky lg:top-4">
          <p className="pc-heading px-1 text-lg font-bold">{t("lw.contents")}</p>
          <p className="mb-2 px-1 text-xs text-[var(--pc-muted)]">{t("lw.contentsHint")}</p>
          <ol className="max-h-[60vh] space-y-1.5 overflow-y-auto pr-1">{nav}</ol>
        </nav>
        <section className="pc-card min-w-0 p-4 sm:p-6" aria-live="polite">
          {center}
        </section>
        <aside className="pc-card h-fit p-4" aria-label={t("lw.studyPanel")}>
          <p className="pc-heading mb-3 text-lg font-bold">{t("lw.studyPanel")}</p>
          {panel}
          {m.source === "document" && m.document_id && (
            <a
              href={`/api/v1/imports/documents/${m.document_id}/file`}
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--pc-accent)] underline-offset-2 hover:underline"
            >
              <ExternalLink className="size-3.5" /> {t("lw.openOriginal")}
            </a>
          )}
          {m.package.length > 1 && (
            <div className="mt-4 border-t border-[var(--pc-card-border)] pt-3" data-testid="lw-package">
              <p className="mb-1.5 text-xs font-bold text-[var(--pc-title)]">{t("lw.packageFiles")}</p>
              <ul className="space-y-1">
                {m.package
                  .filter((f) => f.role !== "primary")
                  .map((f) => (
                    <li key={f.file_id}>
                      <a
                        href={f.source === "document" ? `/api/v1/imports/documents/${f.file_id}/file` : `/api/media?id=${f.file_id}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs text-[var(--pc-accent)] underline-offset-2 hover:underline"
                      >
                        <ExternalLink className="size-3.5 shrink-0" /> {t(k(`cs.role.${f.role}`))}: {f.title}
                      </a>
                    </li>
                  ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </>
  );
}

function NavItem({ n, label, active, tone, onClick }: { n: number; label: string; active: boolean; tone?: string; onClick: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        aria-current={active ? "step" : undefined}
        className={cn(
          "flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-sm transition-colors",
          active
            ? "vk-red border-transparent font-semibold text-white"
            : "border-[var(--pc-card-border)] bg-white/80 text-[var(--pc-title)] hover:bg-white dark:bg-white/5 dark:hover:bg-white/10",
        )}
      >
        <span className={cn("w-6 text-xs tabular-nums", !active && "text-[var(--pc-muted)]")}>{String(n).padStart(2, "0")}</span>
        <span lang="ja" className="min-w-0 flex-1 truncate">
          {label}
        </span>
        {tone && !active && <span className={cn("size-2 shrink-0 rounded-full", tone)} aria-hidden />}
      </button>
    </li>
  );
}

function Notes({ notes, setNotes, onBlur }: { notes: string; setNotes: (v: string) => void; onBlur: () => void }) {
  const { t } = useI18n();
  return (
    <div className="mt-5">
      <label htmlFor="lw-notes" className="mb-1.5 block text-sm font-bold text-[var(--pc-title)]">
        {t("lw.notes")}
      </label>
      <Textarea
        id="lw-notes"
        data-testid="lw-notes"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        onBlur={onBlur}
        maxLength={20000}
        rows={6}
        placeholder={t("lw.notesPlaceholder")}
        className="bg-white/90 dark:bg-white/5"
      />
    </div>
  );
}

function PanelTabs({ tabs, active, onTab, children }: { tabs: Tab[]; active: Tab; onTab: (t: Tab) => void; children: React.ReactNode }) {
  const { t } = useI18n();
  if (!tabs.length) return null;
  return (
    <>
      <div className="grid gap-1.5" role="tablist" aria-label={t("lw.studyPanel")}>
        {tabs.map((x) => (
          <button
            key={x}
            type="button"
            role="tab"
            aria-selected={active === x}
            onClick={() => onTab(x)}
            className={cn(
              "rounded-lg border px-3 py-1.5 text-left text-sm",
              active === x
                ? "border-[var(--pc-selected-border)] bg-[var(--pc-selected-bg)] font-semibold text-[var(--pc-accent)]"
                : "border-[var(--pc-card-border)] bg-white/80 text-[var(--pc-title)] hover:bg-white dark:bg-white/5",
            )}
          >
            {t(k(`lw.tab_${x}`))}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="mt-3 max-h-72 overflow-y-auto rounded-lg border border-[var(--pc-card-border)] bg-white/70 p-3 text-sm dark:bg-white/5" data-testid="lw-tabpanel">
        {children}
      </div>
    </>
  );
}

function Vocab({ m }: { m: MaterialDetail }) {
  const { t } = useI18n();
  if (!m.vocabulary.length) return <p className="text-[var(--pc-muted)]">{t("lw.notAvailable")}</p>;
  return (
    <ul className="space-y-1.5">
      {m.vocabulary.map((v, i) => (
        <li key={`${v.word}-${i}`}>
          <span lang="ja" className="font-semibold">
            {v.word}
          </span>
          {v.reading && (
            <span lang="ja" className="ml-1 text-[var(--pc-muted)]">
              ({v.reading})
            </span>
          )}
          {v.meaning && <span className="block text-xs text-[var(--pc-text)]">{v.meaning}</span>}
        </li>
      ))}
    </ul>
  );
}

// ------------------------------------------------------------------ quiz

function QuizView({ m, aiKeys }: { m: MaterialDetail; aiKeys: boolean }) {
  const { t } = useI18n();
  const [s, setS] = useState<PracticeSession | null>(null);
  const [idx, setIdx] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("explanation");
  const shownAt = useRef(0);
  const total = s?.items.length ?? 0;
  const st = useMaterialState(m, "quiz", total);
  const { save } = st;

  const load = useCallback(
    async (restart = false) => {
      setErr(null);
      try {
        const r = await api(`/learning-materials/${m.id}/session`, materialSessionSchema, {
          method: "POST",
          body: { include_unverified_keys: aiKeys, restart },
        });
        const sess = await api(`/practice/sessions/${r.session_id}`, sessionSchema);
        setS(sess);
        const first = sess.items.findIndex((x) => !x.answer?.selected_option_id);
        setIdx(first >= 0 ? first : 0);
        if (r.resumed && first > 0) toast.message(t("lw.resumed"));
      } catch (e) {
        setErr(e instanceof Error ? e.message : t("lw.sessionError"));
      }
    },
    [m.id, aiKeys, t],
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- memuat/melanjutkan sesi saat workspace dibuka
    void load();
  }, [load]);

  useEffect(() => {
    shownAt.current = nowMs();
    if (s) void save(idx);
  }, [idx, s?.id]); // eslint-disable-line react-hooks/exhaustive-deps -- posisi disimpan hanya saat pindah soal

  if (err)
    return (
      <div className="pc-card p-5" role="alert">
        <p className="font-semibold text-[var(--pc-accent)]">{err}</p>
        <div className="mt-3">
          <BackLink />
        </div>
      </div>
    );
  if (!s) return <Skeleton className="h-96 w-full rounded-2xl" />;

  const item = s.items[idx];
  const answered = s.items.filter((x) => x.answer?.selected_option_id).length;
  const closed = s.status !== "in_progress";

  async function choose(it: SessionItem, optionId: string) {
    if (!s || closed || busy || it.answer?.selected_option_id) return;
    setBusy(true);
    try {
      const next = await api(`/practice/sessions/${s.id}/answers`, sessionSchema, {
        method: "POST",
        body: { question_id: it.question_id, option_id: optionId, time_spent_ms: nowMs() - shownAt.current },
      });
      setS(next);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("lw.answerError"));
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    if (!s) return;
    setBusy(true);
    try {
      setS(await api(`/practice/sessions/${s.id}/submit`, sessionSchema, { method: "POST" }));
      toast.success(t("lw.finished"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("lw.saveError"));
    } finally {
      setBusy(false);
    }
  }

  const tabs: Tab[] = ["transcript", "translation", "explanation", "vocabulary"];
  const panelBody = () => {
    if (tab === "vocabulary") return <Vocab m={m} />;
    if (!item.revealed) return <p className="text-[var(--pc-muted)]">{t("lw.answerFirst")}</p>;
    const text = tab === "transcript" ? (item.transcript_ja ?? (item.category === "listening" ? item.passage_ja : null)) : tab === "translation" ? item.translation_id : item.explanation;
    return (
      <div className="space-y-2">
        {text ? (
          <p lang={tab === "transcript" ? "ja" : undefined} className="whitespace-pre-wrap">
            {text}
          </p>
        ) : (
          <p className="text-[var(--pc-muted)]">{t("lw.notAvailable")}</p>
        )}
        {tab === "explanation" && (
          <Link href={learnerQuestionPath(item.question_id)} target="_blank" className="inline-block text-xs font-semibold text-[var(--pc-accent)] underline">
            {t("lw.openInBank")} {item.code}
          </Link>
        )}
      </div>
    );
  };

  return (
    <Shell
      m={m}
      pos={idx}
      total={total}
      progressLabel={t("lw.answered", { n: answered, total })}
      saving={st.saving}
      onSave={() => void save(idx, { notes: true, toast: true })}
      nav={s.items.map((x, i) => (
        <NavItem
          key={x.question_id}
          n={i + 1}
          label={x.question_type || x.section || t(k(`practice.cat_${x.category}`))}
          active={i === idx}
          tone={x.revealed ? (x.answer?.is_correct ? "bg-emerald-500" : "bg-red-500") : undefined}
          onClick={() => setIdx(i)}
        />
      ))}
      center={
        <div className="space-y-4" data-testid="lw-question">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="pc-heading text-2xl font-bold">{t("lw.question", { n: String(idx + 1).padStart(2, "0") })}</h2>
            <CategoryBadge category={item.category} />
          </div>
          {closed && (
            <p className="rounded-lg bg-[var(--pc-selected-bg)] px-3 py-2 text-sm font-semibold text-[var(--pc-accent)]" data-testid="lw-score">
              {t("lw.score", { correct: s.correct_count ?? 0, total: s.total_questions })}
            </p>
          )}
          <QuestionBody item={item} />
          <ol className="space-y-2">
            {item.options.map((o, i) => {
              const selected = item.answer?.selected_option_id === o.id;
              const isCorrect = item.revealed && item.answer?.correct_option_id === o.id;
              const isWrong = item.revealed && selected && !isCorrect;
              const tokens = tokenArrayFrom((item.furigana?.options as unknown[] | undefined)?.[i]);
              return (
                <li key={o.id}>
                  <button
                    type="button"
                    disabled={closed || busy || !!item.answer?.selected_option_id}
                    onClick={() => void choose(item, o.id)}
                    aria-pressed={selected}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-xl border bg-white/85 px-4 py-2.5 text-left transition-colors disabled:cursor-default dark:bg-white/5",
                      isCorrect
                        ? "border-emerald-500 bg-emerald-500/10"
                        : isWrong
                          ? "border-red-500 bg-red-500/10"
                          : selected
                            ? "border-[var(--pc-accent)]"
                            : "border-[var(--pc-card-border)] hover:border-[var(--pc-selected-border)]",
                    )}
                  >
                    <span className="w-5 text-sm text-[var(--pc-muted)]">{o.position}.</span>
                    <span lang="ja" className="flex-1 text-base leading-loose">
                      {tokens ? <FuriganaText tokens={tokens} inline /> : o.text_ja.trim() === String(o.position) ? <span className="text-sm text-[var(--pc-muted)]">（音声）</span> : o.text_ja}
                    </span>
                    {isCorrect && <CheckCircle2 className="size-5 text-emerald-600" aria-label={t("lw.correct")} />}
                    {isWrong && <XCircle className="size-5 text-red-600" aria-label={t("lw.wrong")} />}
                  </button>
                </li>
              );
            })}
          </ol>
          {item.revealed && (
            <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="lw-feedback">
              <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-bold text-white", item.answer?.is_correct ? "bg-emerald-600" : "bg-red-600")}>
                {item.answer?.is_correct ? t("lw.correct") : t("lw.wrong")}
              </span>
              {item.answer_origin && <AnswerOriginBadge origin={item.answer_origin} />}
              {item.answer_origin === "ai_suggested" && <span className="text-xs text-violet-700 dark:text-violet-300">{t("lw.aiKey")}</span>}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <button
              type="button"
              disabled={idx === 0}
              onClick={() => setIdx((i) => i - 1)}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--pc-card-border)] bg-white/80 px-4 py-2 text-sm font-semibold text-[var(--pc-title)] disabled:opacity-50 dark:bg-white/5"
            >
              <ChevronLeft className="size-4" /> {t("lw.prev")}
            </button>
            {closed ? (
              <button type="button" onClick={() => void load(true)} className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--pc-accent)]">
                <RotateCcw className="size-4" /> {t("lw.restart")}
              </button>
            ) : (
              answered === total && (
                <button type="button" onClick={() => void finish()} disabled={busy} className="text-sm font-semibold text-[var(--pc-accent)] underline-offset-2 hover:underline" data-testid="lw-finish">
                  {t("lw.finish")}
                </button>
              )
            )}
          </div>
        </div>
      }
      panel={
        <>
          <PanelTabs tabs={tabs} active={tab} onTab={setTab}>
            {panelBody()}
          </PanelTabs>
          <Notes notes={st.notes} setNotes={st.setNotes} onBlur={() => st.notesDirty && void save(idx, { notes: true })} />
          <NextButton disabled={idx >= total - 1} onClick={() => setIdx((i) => Math.min(total - 1, i + 1))} />
        </>
      }
    />
  );
}

function NextButton({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      data-testid="lw-next"
      className="vk-red mt-4 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full font-bold text-white shadow-[0_8px_18px_rgb(178_34_42/0.22)] hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50"
    >
      {t("lw.next")} <ArrowRight className="size-4" />
    </button>
  );
}

function initialPos(m: MaterialDetail, view: MaterialView, total: number) {
  const p = m.progress;
  return p.view === view && typeof p.position === "number" ? Math.max(0, Math.min(total - 1, p.position)) : 0;
}

// ------------------------------------------------------------------ reader (PDF / dokumen tanpa soal)

function ReaderView({ m }: { m: MaterialDetail }) {
  const { t } = useI18n();
  const total = m.pages.length;
  const [idx, setIdx] = useState(() => initialPos(m, "reader", total));
  const [tab, setTab] = useState<Tab>("vocabulary");
  const st = useMaterialState(m, "reader", total);
  const { save } = st;
  useEffect(() => {
    void save(idx);
  }, [idx]); // eslint-disable-line react-hooks/exhaustive-deps -- posisi disimpan hanya saat pindah halaman
  const page = m.pages[idx];
  return (
    <Shell
      m={m}
      pos={idx}
      total={total}
      saving={st.saving}
      onSave={() => void save(idx, { notes: true, toast: true })}
      nav={m.pages.map((p, i) => (
        <NavItem key={i} n={i + 1} label={p.page ? t("lw.page", { n: p.page }) : p.text.slice(0, 24)} active={i === idx} onClick={() => setIdx(i)} />
      ))}
      center={
        <article data-testid="lw-reader">
          <h2 className="pc-heading flex items-center gap-2 text-2xl font-bold">
            <FileText className="size-6" aria-hidden /> {page.page ? t("lw.page", { n: page.page }) : t("lw.pageText")}
          </h2>
          <p className="mt-1 text-xs text-[var(--pc-muted)]">{t("lw.sourceNote")}</p>
          <div lang="ja" className="mt-4 max-h-[65vh] overflow-y-auto rounded-xl bg-white/80 p-4 text-base leading-loose whitespace-pre-wrap text-[var(--pc-title)] dark:bg-white/5">
            {page.text}
          </div>
          <div className="mt-4 flex justify-between">
            <button
              type="button"
              disabled={idx === 0}
              onClick={() => setIdx((i) => i - 1)}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--pc-card-border)] bg-white/80 px-4 py-2 text-sm font-semibold text-[var(--pc-title)] disabled:opacity-50 dark:bg-white/5"
            >
              <ChevronLeft className="size-4" /> {t("lw.prev")}
            </button>
          </div>
        </article>
      }
      panel={
        <>
          <PanelTabs tabs={["vocabulary"]} active={tab} onTab={setTab}>
            <Vocab m={m} />
          </PanelTabs>
          <Notes notes={st.notes} setNotes={st.setNotes} onBlur={() => st.notesDirty && void save(idx, { notes: true })} />
          <NextButton disabled={idx >= total - 1} onClick={() => setIdx((i) => Math.min(total - 1, i + 1))} />
        </>
      }
    />
  );
}

// ------------------------------------------------------------------ transcript (audio / video Media Library)

function TranscriptView({ m }: { m: MaterialDetail }) {
  const { t } = useI18n();
  const total = m.sections.length;
  const [idx, setIdx] = useState(() => initialPos(m, "transcript", total));
  const [tab, setTab] = useState<Tab>("transcript");
  const st = useMaterialState(m, "transcript", total);
  const { save } = st;
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    void save(idx);
  }, [idx]); // eslint-disable-line react-hooks/exhaustive-deps -- posisi disimpan hanya saat pindah bagian
  const sec = m.sections[idx];
  const isVideo = m.file_type === "video";
  useEffect(() => {
    if (isVideo && videoRef.current) videoRef.current.currentTime = sec.start;
  }, [isVideo, sec.start]);
  const text = useMemo(() => sec.lines.map((l) => l.text).join("\n"), [sec]);

  return (
    <Shell
      m={m}
      pos={idx}
      total={total}
      saving={st.saving}
      onSave={() => void save(idx, { notes: true, toast: true })}
      nav={m.sections.map((x, i) => (
        <NavItem key={i} n={i + 1} label={x.title} active={i === idx} onClick={() => setIdx(i)} />
      ))}
      center={
        <div className="space-y-4" data-testid="lw-transcript">
          <h2 className="pc-heading text-2xl font-bold" lang="ja">
            {sec.title}
          </h2>
          <div className="rounded-xl bg-[var(--pc-selected-bg)] p-4">
            <p className="mb-2 flex items-center gap-2 text-sm font-bold text-[var(--pc-accent)]">
              <Headphones className="size-4" aria-hidden /> {isVideo ? t("lw.video") : t("lw.audio")} · {fmtDuration(sec.start)}–{fmtDuration(sec.end)}
            </p>
            {m.media_asset_id &&
              (isVideo ? (
                <video ref={videoRef} src={mediaUrl(m.media_asset_id)} controls preload="metadata" className="w-full rounded-lg" />
              ) : (
                <AudioPlayer key={`${m.media_asset_id}-${idx}`} assetId={m.media_asset_id} clip={sec.end > sec.start ? { start: sec.start, end: sec.end } : null} />
              ))}
          </div>
          {sec.summary && <p className="text-sm text-[var(--pc-text)]">{sec.summary}</p>}
          <ol className="space-y-1.5" lang="ja">
            {sec.lines.map((l, i) => (
              <li key={i} className="flex gap-3 rounded-lg bg-white/80 px-3 py-2 text-base leading-relaxed dark:bg-white/5">
                <span className="shrink-0 pt-0.5 text-xs text-[var(--pc-muted)] tabular-nums">{fmtDuration(l.start)}</span>
                <span className="text-[var(--pc-title)]">{l.text}</span>
              </li>
            ))}
          </ol>
        </div>
      }
      panel={
        <>
          <PanelTabs tabs={["transcript", "vocabulary"]} active={tab} onTab={setTab}>
            {tab === "vocabulary" ? (
              <Vocab m={m} />
            ) : text ? (
              <p lang="ja" className="whitespace-pre-wrap">
                {text}
              </p>
            ) : (
              <p className="text-[var(--pc-muted)]">{t("lw.noTranscript")}</p>
            )}
          </PanelTabs>
          <Notes notes={st.notes} setNotes={st.setNotes} onBlur={() => st.notesDirty && void save(idx, { notes: true })} />
          <NextButton disabled={idx >= total - 1} onClick={() => setIdx((i) => Math.min(total - 1, i + 1))} />
        </>
      }
    />
  );
}

// Waktu dinding untuk lama menjawab. Dipanggil hanya dari event handler dan effect.
function nowMs(): number {
  return Date.now();
}
