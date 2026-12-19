"use client";

import { localizeTitle } from "@/lib/i18n/server-text";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Bot,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleX,
  ClipboardList,
  Clock,
  Eye,
  FileText,
  Folder,
  GraduationCap,
  Headphones,
  History,
  ListChecks,
  Loader2,
  Play,
  Settings2,
} from "lucide-react";
import { BrushLine, VkOrnaments } from "@/components/cards/vk-dashboard";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { I18nProvider, INTL_LOCALE, useI18n, type I18nKey, type TVars } from "@/lib/i18n/auth-i18n";
import {
  mockAvailabilitySchema,
  sessionBriefSchema,
  sessionSchema,
  type MockAvailability,
  type SessionBrief,
} from "@/lib/practice-schemas";
import { cn } from "@/lib/utils";
import { AdminLink } from "@/components/questions/admin-link";

const LEVELS = [5, 4, 3, 2, 1] as const;
type Source = "bank" | "auto" | "document";
type Scale = "full" | "half" | "mini";
const SCALE: Record<Scale, number> = { full: 1, half: 0.5, mini: 0.25 };
/** Kelompok pilihan bagian. 文字・語彙 mencakup kategori kanji dan kosakata. */
const GROUPS = [
  { key: "moji", ja: "文字・語彙", cats: ["kanji", "vocabulary"] },
  { key: "bunpou", ja: "文法", cats: ["grammar"] },
  { key: "dokkai", ja: "読解", cats: ["reading"] },
  { key: "choukai", ja: "聴解", cats: ["listening"] },
] as const;
type GroupKey = (typeof GROUPS)[number]["key"];

const SOURCES: { value: Source; icon: typeof Folder }[] = [
  { value: "bank", icon: Folder },
  { value: "auto", icon: Bot },
  { value: "document", icon: FileText },
];

type Tf = (key: I18nKey, vars?: TVars) => string;
const k = (s: string) => s as I18nKey;

/** Sama dengan mock_blueprint.section_minutes di backend. */
function officialMinutes(minutes: number, got: number, full: number) {
  if (got >= full) return minutes;
  return Math.max(3, Math.round((minutes * got) / full));
}

/**
 * Lobi Mock Examination (tema samurai-torii, 40% pemandangan / 60% area kerja).
 * Semua angka dari API yang sudah ada: POST /practice/mock/availability, GET /practice/sessions,
 * POST /practice/mock. Halaman sesi /mock-exam/session/[id] tidak berubah.
 */
export function MockExam() {
  return (
    <I18nProvider>
      <MockExamInner />
    </I18nProvider>
  );
}

function MockExamInner() {
  const { t, locale } = useI18n();
  const intl = INTL_LOCALE[locale];
  const router = useRouter();
  const [level, setLevel] = useState<number>(1);
  const [source, setSource] = useState<Source>("bank");
  const [folderIds, setFolderIds] = useState<string[]>([]);
  const [docId, setDocId] = useState("");
  const [groups, setGroups] = useState<GroupKey[]>(["moji", "bunpou", "dokkai", "choukai"]);
  const [timeMode, setTimeMode] = useState<"official" | "custom">("official");
  const [customMin, setCustomMin] = useState("");
  const [audioMode, setAudioMode] = useState<"linked" | "folder">("linked");
  const [audioFolder, setAudioFolder] = useState("");
  const [aiAnalysis, setAiAnalysis] = useState(true);
  const [advanced, setAdvanced] = useState(false);
  const [scale, setScale] = useState<Scale>("full");
  const [unverified, setUnverified] = useState(false);
  const [unleveled, setUnleveled] = useState(false);

  const [avail, setAvail] = useState<MockAvailability | null>(null);
  const [availError, setAvailError] = useState<string | null>(null);
  const [history, setHistory] = useState<SessionBrief[] | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [historyError, setHistoryError] = useState(false);
  const [allOpen, setAllOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const withChoukai = groups.includes("choukai");

  // Ganti level: pilihan folder/dokumen level lama tidak berlaku lagi
  function pickLevel(l: number) {
    setLevel(l);
    setFolderIds([]);
    setDocId("");
  }

  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAvailError(null);
    api("/practice/mock/availability", mockAvailabilitySchema, {
      method: "POST",
      body: {
        level,
        source,
        folder_ids: source === "bank" ? folderIds : [],
        source_document_id: source === "document" && docId ? docId : null,
        audio_folder_id: audioMode === "folder" && audioFolder ? audioFolder : null,
        include_unverified_keys: unverified,
        include_unleveled: unleveled,
      },
    })
      .then((r) => !cancelled && setAvail(r))
      .catch((e) => {
        if (cancelled) return;
        setAvailError(e instanceof Error ? e.message : "Error");
      });
    return () => {
      cancelled = true;
    };
  }, [level, source, folderIds, docId, audioMode, audioFolder, unverified, unleveled]);

  function loadHistory() {
    setHistoryError(false);
    api("/practice/sessions?limit=100", sessionBriefSchema.array())
      .then((r) => {
        setLoadedAt(Date.now());
        setHistory(r.filter((s) => s.mode === "mock"));
      })
      .catch(() => {
        setHistory([]);
        setHistoryError(true);
      });
  }
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(loadHistory, []);

  const cats = useMemo(
    () => GROUPS.filter((g) => groups.includes(g.key)).flatMap((g) => g.cats as readonly string[]),
    [groups],
  );
  const bp = avail?.blueprint;

  // Pratinjau bagian: jumlah soal yang akan terambil dan waktunya
  const plan = useMemo(() => {
    if (!avail || !bp) return null;
    const f = SCALE[scale];
    const rows = bp.timed_sections.map((ts) => {
      const chosen = ts.categories.filter((c) => cats.includes(c));
      const target = chosen.reduce((a, c) => a + Math.max(1, Math.round((bp.target[c] ?? 0) * f)), 0);
      const got = chosen.reduce(
        (a, c) => a + Math.min(Math.max(1, Math.round((bp.target[c] ?? 0) * f)), avail.by_category[c] ?? 0),
        0,
      );
      const full = ts.categories.reduce((a, c) => a + (bp.target[c] ?? 0), 0);
      return { ...ts, chosen, target, got, minutes: chosen.length ? officialMinutes(ts.official_minutes, got, full) : 0 };
    });
    const active = rows.filter((r) => r.got > 0);
    const custom = Number(customMin);
    if (timeMode === "custom" && custom > 0) {
      const weight = active.reduce((a, r) => a + r.official_minutes, 0) || 1;
      for (const r of active) r.minutes = Math.max(1, Math.round((custom * r.official_minutes) / weight));
    }
    return {
      rows,
      total: active.reduce((a, r) => a + r.got, 0),
      target: rows.reduce((a, r) => a + r.target, 0),
      minutes: active.reduce((a, r) => a + r.minutes, 0),
    };
  }, [avail, bp, cats, scale, timeMode, customMin]);

  const inProgress = history?.find((h) => h.status === "in_progress");
  const customInvalid = timeMode === "custom" && !(Number(customMin) >= 5 && Number(customMin) <= 300);
  const canStart =
    !busy && !!plan && plan.total >= 10 && cats.length > 0 && !customInvalid && (source !== "document" || !!docId);
  // Alasan tombol mulai nonaktif (urut dari yang paling perlu diperbaiki)
  const blocker = !cats.length
    ? t("mock.needGroup")
    : source === "document" && !docId
      ? t("mock.needDoc")
      : customInvalid
        ? t("mock.customInvalid")
        : plan && plan.total < 10
          ? t("mock.needMin", { n: plan.total })
          : null;

  async function start() {
    setBusy(true);
    try {
      const s = await api("/practice/mock", sessionSchema, {
        method: "POST",
        body: {
          level,
          source,
          categories: cats,
          folder_ids: source === "bank" ? folderIds : [],
          source_document_id: source === "document" ? docId || null : null,
          audio_folder_id: audioMode === "folder" && audioFolder ? audioFolder : null,
          scale,
          time_mode: timeMode,
          custom_minutes: timeMode === "custom" ? Number(customMin) : null,
          include_unverified_keys: unverified,
          include_unleveled: unleveled,
          ai_analysis: aiAnalysis,
        },
      });
      router.push(`/mock-exam/session/${s.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("mock.startError"));
      setBusy(false);
    }
  }

  const done = history?.filter((h) => h.status !== "in_progress" && h.status !== "abandoned") ?? [];
  const passed = done.filter((h) => h.estimated_result?.verdict === "pass").length;
  const failed = done.filter((h) => h.estimated_result?.verdict === "fail").length;
  const scores = done.map(scorePct).filter((x): x is number => x !== null);
  const avg = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;

  const weekAgo = loadedAt - 7 * 864e5;
  const doneWeek = done.filter((h) => new Date(h.started_at).getTime() >= weekAgo).length;
  const est = done
    .map((h) => h.estimated_result)
    .filter((e): e is NonNullable<typeof e> => e?.total_estimate !== undefined && !!e?.total_max);
  const sameMax = est.length > 0 && est.every((e) => e.total_max === est[0].total_max);
  const avgEst = sameMax ? Math.round(est.reduce((a, e) => a + (e.total_estimate ?? 0), 0) / est.length) : null;
  const pctOf = (n: number) =>
    done.length
      ? t("mock.pctOfTotal", {
          pct: ((n / done.length) * 100).toLocaleString(intl, { maximumFractionDigits: 1, minimumFractionDigits: 1 }),
        })
      : t("mock.noExam");

  return (
    <div className="manabi-glass manabi-omatsuri manabi-samurai manabi-mock relative" data-testid="mock-page">
      <SceneBackdrop theme="samurai-torii" />
      <VkOrnaments />
      <div className="mx-auto w-full max-w-[var(--mx-content-max-width)] pb-8">
        {/* 40% atas: pemandangan samurai dan torii, judul duduk di dasarnya */}
        <header className="manabi-mock-hero pb-5">
          <div className="mx-hero-glow w-fit max-w-full min-w-0">
            <div className="flex items-center gap-4">
              <span aria-hidden className="vk-red grid size-16 shrink-0 place-items-center rounded-2xl text-white sm:size-[72px]">
                <GraduationCap className="size-8 sm:size-9" strokeWidth={1.8} />
              </span>
              <div className="min-w-0">
                <h1 className="font-serif text-3xl leading-tight font-semibold text-[var(--mx-title)] sm:text-[44px]">{t("mock.title")}</h1>
                <p lang="ja" data-testid="mock-title-ja" className="flex items-center gap-3 text-[var(--maple-accent)]">
                  <span className="font-serif-jp text-lg font-semibold tracking-[0.12em] whitespace-nowrap sm:text-xl">{t("mock.titleJa")}</span>
                  <BrushLine className="h-3 w-20 shrink-0 sm:w-36" />
                </p>
              </div>
            </div>
            <p className="mt-2.5 max-w-lg text-sm font-medium text-[var(--mx-text)] sm:text-[15px]">{t("mock.subtitle")}</p>
          </div>
        </header>

        {inProgress && (
          <Alert className="mb-4 bg-white/90 dark:bg-black/40">
            <Clock />
            <AlertTitle>{t("mock.inProgressTitle")}</AlertTitle>
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>{t("mock.inProgressBody", { title: localizeTitle(inProgress.title), a: inProgress.answered, b: inProgress.total_questions })}</span>
              <Button size="sm" asChild>
                <Link href={`/mock-exam/session/${inProgress.id}`}>{t("mock.continue")}</Link>
              </Button>
            </AlertDescription>
          </Alert>
        )}

        {/* 60% bawah: area kerja */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.38fr)_minmax(0,1fr)] xl:gap-5">
          {/* ------------------------------------------------ konfigurasi */}
          <section className="mx-panel mx-wave min-w-0 p-4 sm:p-5" aria-labelledby="cfg-title">
            <PanelTitle id="cfg-title" icon={<ListChecks className="size-5" />} ja={t("mock.cfgJa")}>
              {t("mock.cfgTitle")}
            </PanelTitle>

            <Step n={1} title={t("mock.step1")}>
              <div role="radiogroup" aria-label={t("mock.step1")} className="grid grid-cols-5 gap-2 sm:gap-3">
                {LEVELS.map((l) => (
                  <button
                    key={l}
                    type="button"
                    role="radio"
                    aria-checked={level === l}
                    onClick={() => pickLevel(l)}
                    className={cn(
                      "rounded-full border py-2.5 text-base font-bold transition-colors focus-visible:ring-2 focus-visible:ring-[var(--maple-accent)]/40 focus-visible:outline-none sm:text-lg",
                      level === l ? "vk-red border-transparent text-white" : "samurai-soft hover:bg-white dark:hover:bg-white/10",
                    )}
                  >
                    N{l}
                  </button>
                ))}
              </div>
            </Step>

            <Step n={2} title={t("mock.step2")}>
              <div role="radiogroup" aria-label={t("mock.step2")} className="grid gap-2 sm:grid-cols-3 sm:gap-3">
                {SOURCES.map((s) => {
                  const on = source === s.value;
                  return (
                    <button
                      key={s.value}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setSource(s.value)}
                      className={cn(
                        "flex items-start gap-2.5 rounded-xl border p-3 text-left transition-colors focus-visible:ring-2 focus-visible:ring-[var(--maple-accent)]/40 focus-visible:outline-none",
                        on ? "mx-selected" : "samurai-soft hover:bg-white/90 dark:hover:bg-white/10",
                      )}
                    >
                      <span
                        className={cn(
                          "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border-2",
                          on ? "border-[var(--maple-accent)]" : "border-[var(--mx-muted)]/60",
                        )}
                        aria-hidden
                      >
                        {on && <span className="size-2 rounded-full bg-[var(--maple-accent)]" />}
                      </span>
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 text-sm font-bold text-[var(--mx-title)]">
                          <s.icon className="size-4 shrink-0" aria-hidden /> {t(k(`mock.src_${s.value}`))}
                        </span>
                        <span className="mt-1 block text-xs leading-snug text-[var(--mx-muted)]">{t(k(`mock.src_${s.value}_desc`))}</span>
                      </span>
                    </button>
                  );
                })}
              </div>

              {source === "bank" && (
                <div className="mt-3">
                  <p className="mb-2 text-xs text-[var(--mx-muted)]">{t("mock.folderNote", { n: level })}</p>
                  {!avail ? (
                    <Skeleton className="h-8 w-2/3" />
                  ) : avail.folders.length === 0 ? (
                    <p className="text-sm">
                      {t("mock.noFolder", { n: level })}{" "}
                      <AdminLink href="/resources/content-studio/files" className="text-[var(--maple-accent)] underline">
                        {t("mock.setFolderLevel")}
                      </AdminLink>
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2" aria-label={t("mock.folderAria")}>
                      {avail.folders.map((f) => {
                        const on = folderIds.includes(f.id);
                        return (
                          <button
                            key={f.id}
                            type="button"
                            aria-pressed={on}
                            onClick={() => setFolderIds((x) => (on ? x.filter((i) => i !== f.id) : [...x, f.id]))}
                            className={cn(
                              "flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors",
                              on ? "vk-red border-transparent text-white" : "bg-white/85 hover:bg-white dark:bg-white/10",
                            )}
                          >
                            <Folder className="size-3.5" aria-hidden /> {f.name}
                            <span className="tabular-nums opacity-80">· {f.questions}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
              {source === "document" && (
                <div className="mt-3 space-y-1">
                  <Label htmlFor="mock-doc" className="text-xs">
                    {t("mock.docLabel", { n: level })}
                  </Label>
                  <NativeSelect id="mock-doc" value={docId} onChange={(e) => setDocId(e.target.value)} className="w-full">
                    <option value="">{t("mock.docPick")}</option>
                    {avail?.documents.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.filename} {d.folder_name ? `(${d.folder_name})` : ""} · {t("mock.docQuestions", { n: d.questions })}
                      </option>
                    ))}
                  </NativeSelect>
                  {avail && avail.documents.length === 0 && (
                    <p className="text-xs text-[var(--mx-muted)]">
                      {t("mock.noDoc", { n: level })}{" "}
                      <Link href="/import" className="text-[var(--maple-accent)] underline">
                        {t("mock.importDoc")}
                      </Link>
                    </p>
                  )}
                </div>
              )}
              {source === "auto" && <p className="mt-3 text-xs text-[var(--mx-muted)]">{t("mock.autoNote", { n: level })}</p>}
            </Step>

            <Step n={3} title={t("mock.step3")}>
              <div className="grid gap-3 md:grid-cols-3">
                <SubPanel icon={<ListChecks className="size-4" />} title={t("mock.fmtSub")}>
                  {GROUPS.map((g) => {
                    const on = groups.includes(g.key);
                    return (
                      <label key={g.key} className="flex cursor-pointer items-center gap-2 py-1 text-sm">
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => setGroups((x) => (on ? x.filter((y) => y !== g.key) : [...x, g.key]))}
                          className="size-4 accent-[var(--maple-accent)]"
                        />
                        <span lang="ja" className="font-semibold whitespace-nowrap">
                          {g.ja}
                        </span>
                        {locale !== "ja" && <span className="text-xs text-[var(--mx-muted)]">{t(k(`mock.group_${g.key}`))}</span>}
                      </label>
                    );
                  })}
                </SubPanel>
                <SubPanel icon={<Clock className="size-4" />} title={t("mock.timeSub")}>
                  <label className="flex cursor-pointer items-center gap-2 py-1 text-sm">
                    <input
                      type="radio"
                      name="time"
                      checked={timeMode === "official"}
                      onChange={() => setTimeMode("official")}
                      className="size-4 accent-[var(--maple-accent)]"
                    />
                    {t("mock.timeOfficial", { n: bp ? bp.official_total_minutes : "..." })}
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 py-1 text-sm">
                    <input
                      type="radio"
                      name="time"
                      checked={timeMode === "custom"}
                      onChange={() => setTimeMode("custom")}
                      className="size-4 accent-[var(--maple-accent)]"
                    />
                    {t("mock.timeCustom")}
                    <Input
                      id="custom-minutes"
                      aria-label={t("mock.customAria")}
                      type="number"
                      min={5}
                      max={300}
                      placeholder={t("mock.minutesPh")}
                      value={customMin}
                      disabled={timeMode !== "custom"}
                      onChange={(e) => setCustomMin(e.target.value)}
                      className="h-8 w-20"
                    />
                  </label>
                  {customInvalid && <p className="text-destructive text-xs">{t("mock.customInvalid")}</p>}
                  <p className="mt-1 text-xs text-[var(--mx-muted)]">{t("mock.timerNote")}</p>
                </SubPanel>
                <SubPanel icon={<Headphones className="size-4" />} title={t("mock.audioSub")}>
                  <fieldset disabled={!withChoukai} className="disabled:opacity-50" aria-describedby={withChoukai ? undefined : "audio-off"}>
                    <label className="flex cursor-pointer items-center gap-2 py-1 text-sm">
                      <input
                        type="radio"
                        name="audio"
                        checked={audioMode === "linked"}
                        onChange={() => setAudioMode("linked")}
                        className="size-4 accent-[var(--maple-accent)]"
                      />
                      {t("mock.audioLinked")}
                    </label>
                    <label className="flex cursor-pointer items-center gap-2 py-1 text-sm">
                      <input
                        type="radio"
                        name="audio"
                        checked={audioMode === "folder"}
                        onChange={() => setAudioMode("folder")}
                        className="size-4 accent-[var(--maple-accent)]"
                      />
                      {t("mock.audioFolder")}
                    </label>
                    {audioMode === "folder" && (
                      <NativeSelect
                        aria-label={t("mock.audioFolderAria")}
                        value={audioFolder}
                        onChange={(e) => setAudioFolder(e.target.value)}
                        className="mt-1 w-full"
                      >
                        <option value="">{t("mock.pickFolder")}</option>
                        {avail?.audio_folders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {t("mock.audioOption", { name: f.name, n: f.questions })}
                          </option>
                        ))}
                      </NativeSelect>
                    )}
                  </fieldset>
                  {!withChoukai && (
                    <p id="audio-off" className="mt-1 text-xs text-[var(--mx-muted)]">
                      {t("mock.audioNeedsChoukai")}
                    </p>
                  )}
                  <Link href="/media/chokai" className="mt-1 inline-flex items-center gap-1 text-xs text-[var(--maple-accent)] underline">
                    {t("mock.importAudio")} <ChevronRight className="size-3" />
                  </Link>
                </SubPanel>
              </div>
            </Step>

            <div className="samurai-soft mb-4 flex items-start gap-3 rounded-xl p-3">
              <Switch id="mock-ai" checked={aiAnalysis} onCheckedChange={setAiAnalysis} className="mt-0.5" />
              <div>
                <Label htmlFor="mock-ai" className="font-semibold">
                  {t("mock.aiTitle")}
                </Label>
                <p className="text-xs text-[var(--mx-muted)]">{t("mock.aiNote")}</p>
              </div>
            </div>

            {(availError || (avail && (avail.listening_without_audio > 0 || (avail.unleveled > 0 && !unleveled)))) && (
              <div className="mb-4 space-y-1 text-xs" role="status">
                {availError && <p className="text-destructive">{availError}</p>}
                {avail && avail.listening_without_audio > 0 && withChoukai && (
                  <p className="flex items-start gap-1.5 text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    {t("mock.warnNoAudio", { n: avail.listening_without_audio })}
                  </p>
                )}
                {avail && avail.unleveled > 0 && !unleveled && (
                  <p className="flex items-start gap-1.5 text-[var(--mx-muted)]">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    {t("mock.warnUnleveled", { n: avail.unleveled })}
                  </p>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setAdvanced((v) => !v)}
              aria-expanded={advanced}
              className="flex items-center gap-1.5 text-sm font-semibold text-[var(--mx-title)]"
            >
              <Settings2 className="size-4" aria-hidden /> {t("mock.advanced")}
              <ChevronDown className={cn("size-4 transition-transform", advanced && "rotate-180")} aria-hidden />
            </button>
            {advanced && (
              <div className="samurai-soft mt-3 grid gap-3 rounded-xl p-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="mock-scale" className="text-xs">
                    {t("mock.scaleLabel")}
                  </Label>
                  <NativeSelect id="mock-scale" value={scale} onChange={(e) => setScale(e.target.value as Scale)} className="w-full">
                    {(Object.keys(SCALE) as Scale[]).map((s) => (
                      <option key={s} value={s}>
                        {t("mock.scaleOption", { label: t(k(`mock.scale_${s}`)), pct: Math.round(SCALE[s] * 100) })}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
                <label className="flex items-start gap-2 text-xs">
                  <Switch checked={unverified} onCheckedChange={setUnverified} aria-label={t("mock.unverifiedTitle")} />
                  <span>
                    <span className="font-semibold">{t("mock.unverifiedTitle")}</span>
                    <span className="block text-[var(--mx-muted)]">{t("mock.unverifiedNote")}</span>
                  </span>
                </label>
                <label className="flex items-start gap-2 text-xs">
                  <Switch checked={unleveled} onCheckedChange={setUnleveled} aria-label={t("mock.unleveledTitle")} />
                  <span>
                    <span className="font-semibold">{t("mock.unleveledTitle")}</span>
                    <span className="block text-[var(--mx-muted)]">{t("mock.unleveledNote")}</span>
                  </span>
                </label>
              </div>
            )}
          </section>

          {/* ------------------------------------------------ kolom kanan: format, riwayat, tombol mulai */}
          <div className="flex min-w-0 flex-col gap-4 xl:gap-5">
            <section className="mx-panel mx-wave p-4 sm:p-5" aria-labelledby="fmt-title" data-testid="format-panel">
              <PanelTitle id="fmt-title" icon={<ListChecks className="size-5" />} ja={t("mock.fmtJa")}>
                {t("mock.fmtTitle", { n: level })}
              </PanelTitle>
              {!plan || !bp ? (
                availError ? (
                  <p className="text-destructive text-sm">{availError}</p>
                ) : (
                  <Skeleton className="h-40 w-full" />
                )
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="mx-thead text-left text-xs">
                        <th className="rounded-l-lg px-2 py-2 font-semibold">{t("mock.colSection")}</th>
                        <th className="py-2 text-right font-semibold">{t("mock.colQuestions")}</th>
                        <th className="rounded-r-lg px-2 py-2 text-right font-semibold">{t("mock.colTime")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {plan.rows.map((r) => (
                        <tr key={r.key} className={cn("border-t border-black/5 dark:border-white/10", !r.chosen.length && "opacity-45")}>
                          <td className="px-2 py-2" lang="ja">
                            <span className="text-[13px] leading-tight font-medium">{localizeTitle(r.title)}</span>
                          </td>
                          <td className={cn("py-2 text-right tabular-nums", r.got < r.target && "font-semibold text-[#b8743a] dark:text-amber-300")}>
                            {r.chosen.length ? `${r.got}/${r.target}` : "-"}
                          </td>
                          <td className="px-2 py-2 text-right whitespace-nowrap tabular-nums">
                            {r.chosen.length && r.got ? t("mock.minutes", { n: r.minutes }) : t("mock.minutesParen", { n: r.official_minutes })}
                          </td>
                        </tr>
                      ))}
                      <tr className="mx-total font-bold">
                        <td className="rounded-l-lg px-2 py-2">{t("mock.total")}</td>
                        <td className="py-2 text-right whitespace-nowrap tabular-nums">{t("mock.totalQuestions", { n: plan.total })}</td>
                        <td className="rounded-r-lg px-2 py-2 text-right whitespace-nowrap tabular-nums">{t("mock.minutes", { n: plan.minutes })}</td>
                      </tr>
                    </tbody>
                  </table>
                  <p className="mt-2 text-xs leading-relaxed text-[var(--mx-muted)]">
                    {t("mock.passRule", {
                      pass: bp.pass_total,
                      max: bp.total_max,
                      mins: bp.scoring_sections.map((s) => `${s.min}`).join("/"),
                      names: bp.scoring_sections.map((s) => s.title.replace(/（.*）/, "")).join(", "),
                    })}
                  </p>
                </div>
              )}
            </section>

            <section className="mx-panel mx-wave flex min-h-0 flex-1 flex-col p-4 sm:p-5" aria-labelledby="hist-title">
              <div className="mb-2 flex items-center justify-between gap-2">
                <PanelTitle id="hist-title" icon={<History className="size-5" />} ja={t("mock.histJa")} className="mb-0">
                  {t("mock.histTitle")}
                </PanelTitle>
                {history && history.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setAllOpen(true)}
                    className="flex shrink-0 items-center gap-1 rounded-full bg-white/85 px-3.5 py-1.5 text-xs font-bold whitespace-nowrap text-[var(--maple-accent)] shadow-sm hover:bg-white dark:bg-white/10"
                  >
                    {t("mock.seeAll")} <ArrowRight className="size-3.5" />
                  </button>
                )}
              </div>
              <div className="relative min-h-0 flex-1 overflow-auto" data-testid="mock-history">
                <HistoryList items={history} error={historyError} onRetry={loadHistory} limit={3} t={t} intl={intl} />
              </div>

              <div className="mt-4 border-t border-[var(--mx-panel-border)] pt-4">
                {plan && (
                  <p className="mb-2 text-center text-sm font-semibold text-[var(--mx-title)]" data-testid="mock-ready">
                    {t("mock.readyLine", { n: plan.total, m: plan.minutes, level })}
                  </p>
                )}
                <Button
                  onClick={start}
                  disabled={!canStart}
                  aria-describedby="mock-start-note"
                  className="samurai-primary relative mx-auto flex h-12 w-full max-w-sm overflow-hidden rounded-full text-base font-bold sm:text-lg"
                >
                  <Seigaiha className="pointer-events-none absolute -bottom-1 left-0 h-[46px] w-[120px] opacity-25" />
                  <Seigaiha className="pointer-events-none absolute right-0 -bottom-1 h-[46px] w-[120px] -scale-x-100 opacity-25" />
                  {busy ? <Loader2 className="animate-spin" /> : <Play className="fill-current" />} {t("mock.start")}
                </Button>
                <p id="mock-start-note" className="mt-2 text-center text-xs text-[var(--mx-muted)]">
                  {blocker ? <span className="font-medium text-[var(--maple-accent)]">{blocker}</span> : t("mock.estimateNote")}
                </p>
              </div>
            </section>
          </div>
        </div>

        <section aria-label={t("mock.statsLabel")} className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          <Stat
            icon={<ClipboardList className="size-6" />}
            label={t("mock.statTotal")}
            value={history ? String(done.length) : null}
            sub={t("mock.statWeek", { n: doneWeek })}
            subTone={doneWeek ? "text-[#4f7f58]" : undefined}
          />
          <Stat
            icon={<CircleCheck className="size-6" />}
            label={t("mock.statPass")}
            value={history ? String(passed) : null}
            sub={pctOf(passed)}
            subTone="text-[#4f7f58]"
          />
          <Stat
            icon={<CircleX className="size-6" />}
            label={t("mock.statFail")}
            value={history ? String(failed) : null}
            sub={pctOf(failed)}
            subTone="text-[var(--maple-accent)]"
          />
          <Stat
            icon={<BarChart3 className="size-6" />}
            label={t("mock.statAvg")}
            value={history ? (avgEst !== null ? `${avgEst} / ${est[0].total_max}` : avg === null ? "-" : `${avg}%`) : null}
            sub={avg === null ? t("mock.noScore") : t("mock.estimate", { pct: avg.toLocaleString(intl) })}
            subTone="text-[#4f7f58]"
          />
        </section>
      </div>

      <Dialog open={allOpen} onOpenChange={setAllOpen}>
        <DialogContent className="max-h-[80vh] overflow-auto">
          <DialogHeader>
            <DialogTitle>{t("mock.allTitle")}</DialogTitle>
            <DialogDescription>{t("mock.estimateNote")}</DialogDescription>
          </DialogHeader>
          <HistoryList items={history} error={historyError} onRetry={loadHistory} t={t} intl={intl} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function scorePct(h: SessionBrief): number | null {
  const e = h.estimated_result;
  if (e?.total_estimate !== undefined && e.total_max) return Math.round((e.total_estimate / e.total_max) * 100);
  if (h.correct_count !== null && h.total_questions) return Math.round((h.correct_count / h.total_questions) * 100);
  return null;
}

const SOURCE_ICON: Record<string, typeof Folder> = { bank: Folder, auto: Bot, document: FileText };

function HistoryList({
  items,
  error,
  onRetry,
  limit,
  t,
  intl,
}: {
  items: SessionBrief[] | null;
  error: boolean;
  onRetry: () => void;
  limit?: number;
  t: Tf;
  intl: string;
}) {
  if (items === null) return <Skeleton className="h-32 w-full" />;
  if (error)
    return (
      <p className="text-sm">
        {t("mock.histError")}{" "}
        <button type="button" className="text-[var(--maple-accent)] underline" onClick={onRetry}>
          {t("mock.retry")}
        </button>
      </p>
    );
  if (!items.length)
    return (
      <div className="flex flex-col items-center gap-2 py-4 text-center" data-testid="mock-history-empty">
        <p className="self-start text-sm text-[var(--mx-text)]">{t("mock.histEmpty")}</p>
        <span className="mx-empty-icon mt-2 grid size-16 place-items-center rounded-2xl" aria-hidden>
          <ClipboardList className="size-8" strokeWidth={1.5} />
        </span>
        <p className="max-w-xs text-xs text-[var(--mx-muted)]">{t("mock.histEmptyHint")}</p>
      </div>
    );
  return (
    <table className="w-full min-w-[500px] text-left text-[12.5px]">
      <thead>
        <tr className="mx-thead text-xs">
          <th className="rounded-l-lg px-2 py-2 font-semibold">{t("mock.colDate")}</th>
          <th className="px-2 py-2 font-semibold">{t("mock.colLevel")}</th>
          <th className="px-2 py-2 font-semibold">{t("mock.colType")}</th>
          <th className="px-2 py-2 text-right font-semibold">{t("mock.colScore")}</th>
          <th className="px-2 py-2 font-semibold">{t("mock.colStatus")}</th>
          <th className="rounded-r-lg px-2 py-2 text-right font-semibold">{t("mock.colAction")}</th>
        </tr>
      </thead>
      <tbody>
        {(limit ? items.slice(0, limit) : items).map((h) => {
          const e = h.estimated_result;
          const lvl = h.level ?? e?.level ?? Number(/N(\d)/.exec(h.title)?.[1] ?? 1);
          const pct = scorePct(h);
          const SrcIcon = h.source ? SOURCE_ICON[h.source] : undefined;
          const srcLabel = h.source === "auto" ? t("mock.srcAutoShort") : h.source ? t(k(`mock.src_${h.source}`)) : null;
          const verdict =
            h.status === "in_progress"
              ? { t: t("mock.v_progress"), c: "bg-[#e3e8f1] text-[#5a6f93]", icon: Clock }
              : h.status === "abandoned"
                ? { t: t("mock.v_abandoned"), c: "bg-muted text-muted-foreground", icon: null }
                : e?.verdict === "pass"
                  ? { t: t("mock.v_pass"), c: "bg-[#e3efe1] text-[#4f7f58]", icon: CircleCheck }
                  : e?.verdict === "fail"
                    ? { t: t("mock.v_fail"), c: "bg-[#f6e1dc] text-[#bd252d]", icon: CircleX }
                    : { t: t("mock.v_unknown"), c: "bg-muted text-muted-foreground", icon: null };
          const ja = e?.verdict === "pass" ? "合格" : e?.verdict === "fail" ? "不合格" : undefined;
          const open = h.status === "in_progress" ? t("mock.continue") : t("mock.viewResult");
          return (
            <tr key={h.id} className="border-b border-[rgb(241_214_203/0.14)] last:border-b-0 dark:border-white/10">
              <td className="px-2 py-2.5 whitespace-nowrap">
                {new Date(h.started_at).toLocaleString(intl, {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </td>
              <td className="px-2 py-2.5">
                <span className="rounded-md bg-[#f9dcd7] px-2 py-0.5 text-xs font-bold text-[#a3172a] dark:bg-white/10 dark:text-[#ffb3b9]">N{lvl}</span>
              </td>
              <td className="px-2 py-2.5 whitespace-nowrap">
                {SrcIcon && srcLabel ? (
                  <span className="inline-flex items-center gap-1.5">
                    <SrcIcon className="size-4 text-[var(--mx-muted)]" aria-hidden /> {srcLabel}
                  </span>
                ) : (
                  <span className="text-[var(--mx-muted)]">{h.title}</span>
                )}
              </td>
              <td className="px-2 py-2.5 text-right font-semibold whitespace-nowrap tabular-nums">
                {e?.total_estimate !== undefined && e.total_max
                  ? `${e.total_estimate} / ${e.total_max}`
                  : h.status === "in_progress"
                    ? t("mock.answeredOf", { a: h.answered, b: h.total_questions })
                    : pct !== null
                      ? `${pct}%`
                      : "-"}
              </td>
              <td className="px-2 py-2.5">
                <span
                  title={ja}
                  className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap", verdict.c)}
                >
                  {verdict.icon && <verdict.icon className="size-3.5" aria-hidden />}
                  {verdict.t}
                  {ja && (
                    <span lang="ja" className="sr-only">
                      {ja}
                    </span>
                  )}
                </span>
              </td>
              <td className="px-2 py-2.5">
                <span className="flex justify-end gap-0.5">
                  <Link
                    href={`/mock-exam/session/${h.id}`}
                    aria-label={open}
                    title={open}
                    className="grid size-8 place-items-center rounded-lg text-[var(--mx-muted)] hover:bg-[#f9dcd7] hover:text-[#a3172a]"
                  >
                    <Eye className="size-[17px]" />
                  </Link>
                  {h.status !== "in_progress" && h.status !== "abandoned" && (
                    <Link
                      href={`/mock-exam/session/${h.id}#analisis`}
                      aria-label={t("mock.viewAnalysis")}
                      title={t("mock.viewAnalysis")}
                      className="grid size-8 place-items-center rounded-lg text-[var(--mx-muted)] hover:bg-[#f9dcd7] hover:text-[#a3172a]"
                    >
                      <BarChart3 className="size-[17px]" />
                    </Link>
                  )}
                </span>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function PanelTitle({
  id,
  icon,
  ja,
  className,
  children,
}: {
  id: string;
  icon: React.ReactNode;
  ja: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <h2 id={id} className={cn("mb-4 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-lg font-bold text-[var(--maple-accent)] sm:text-xl", className)}>
      <span aria-hidden className="shrink-0">
        {icon}
      </span>
      {children}
      {ja && (
        <span lang="ja" className="text-xs font-medium text-[var(--mx-text)] sm:text-sm">
          ({ja})
        </span>
      )}
    </h2>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="mb-4">
      <h3 className="mb-2.5 flex items-center gap-2 font-bold text-[var(--maple-accent)]">
        <span className="samurai-primary grid size-6 place-items-center rounded-full text-xs font-bold text-white" aria-hidden>
          {n}
        </span>
        {title}
      </h3>
      {children}
    </div>
  );
}

function SubPanel({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="samurai-soft rounded-xl p-3">
      <p className="mb-1.5 flex items-center gap-1.5 text-sm font-bold text-[var(--mx-title)]">
        {icon} {title}
      </p>
      {children}
    </div>
  );
}

function Stat({
  icon,
  label,
  value,
  sub,
  subTone,
}: {
  icon: React.ReactNode;
  label: string;
  value: string | null;
  sub?: string;
  subTone?: string;
}) {
  return (
    <div className="mx-panel flex min-h-[96px] items-center gap-3 p-3.5 sm:gap-4 sm:p-5">
      <span
        className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/85 text-[var(--maple-accent)] shadow-sm sm:size-12 dark:bg-white/10"
        aria-hidden
      >
        {icon}
      </span>
      <div className="min-w-0">
        <p className="text-xs leading-tight text-[var(--mx-muted)] sm:text-sm">{label}</p>
        {value === null ? (
          <Skeleton className="mt-1 h-7 w-12" />
        ) : (
          <>
            <p className="text-xl font-bold text-[var(--mx-title)] tabular-nums sm:text-[26px]">{value}</p>
            {sub && <p className={cn("text-[11px] font-semibold text-[var(--mx-muted)] sm:text-xs", subTone)}>{sub}</p>}
          </>
        )}
      </div>
    </div>
  );
}

/** Ornamen gelombang seigaiha (SVG original) untuk tombol mulai. */
function Seigaiha({ className }: { className?: string }) {
  const arcs = [];
  for (let row = 0; row < 3; row++)
    for (let col = -1; col < 5; col++) {
      const cx = col * 30 + (row % 2 ? 15 : 0);
      const cy = 46 - row * 10;
      for (const r of [14, 10, 6]) arcs.push(<path key={`${row}-${col}-${r}`} d={`M${cx - r} ${cy} a${r} ${r} 0 0 1 ${r * 2} 0`} />);
    }
  return (
    <svg viewBox="0 0 120 46" className={className} fill="none" stroke="white" strokeWidth="1.3" aria-hidden>
      {arcs}
    </svg>
  );
}
