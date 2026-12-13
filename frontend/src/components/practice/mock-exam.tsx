"use client";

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
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { BrushLine, VkOrnaments } from "@/components/cards/vk-dashboard";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { api } from "@/lib/api";
import {
  mockAvailabilitySchema,
  sessionBriefSchema,
  sessionSchema,
  type MockAvailability,
  type SessionBrief,
} from "@/lib/practice-schemas";
import { cn } from "@/lib/utils";

const LEVELS = [5, 4, 3, 2, 1] as const;
type Source = "bank" | "auto" | "document";
type Scale = "full" | "half" | "mini";
const SCALE: Record<Scale, { label: string; factor: number }> = {
  full: { label: "Penuh", factor: 1 },
  half: { label: "Setengah", factor: 0.5 },
  mini: { label: "Mini", factor: 0.25 },
};
/** Kelompok pilihan bagian. 文字・語彙 mencakup kategori kanji dan kosakata. */
const GROUPS = [
  {
    key: "moji",
    ja: "文字・語彙",
    id: "Kanji & Kosakata",
    cats: ["kanji", "vocabulary"],
  },
  { key: "bunpou", ja: "文法", id: "Grammar", cats: ["grammar"] },
  { key: "dokkai", ja: "読解", id: "Reading", cats: ["reading"] },
  { key: "choukai", ja: "聴解", id: "Listening", cats: ["listening"] },
] as const;
type GroupKey = (typeof GROUPS)[number]["key"];

const SOURCES: {
  value: Source;
  title: string;
  desc: string;
  icon: typeof Folder;
}[] = [
  {
    value: "bank",
    title: "Question Bank",
    desc: "Soal berkunci dari folder bank soal sesuai level.",
    icon: Folder,
  },
  {
    value: "auto",
    title: "Otomatis (AI Agent)",
    desc: "Dipilih otomatis dari bank & dokumen, kategori lemah diutamakan.",
    icon: Bot,
  },
  {
    value: "document",
    title: "Dokumen Import",
    desc: "Hanya soal dari satu dokumen yang sudah diimport.",
    icon: FileText,
  },
];

/** Sama dengan mock_blueprint.section_minutes di backend. */
function officialMinutes(minutes: number, got: number, full: number) {
  if (got >= full) return minutes;
  return Math.max(3, Math.round((minutes * got) / full));
}

export function MockExam() {
  const router = useRouter();
  const [level, setLevel] = useState<number>(1);
  const [source, setSource] = useState<Source>("bank");
  const [folderIds, setFolderIds] = useState<string[]>([]);
  const [docId, setDocId] = useState("");
  const [groups, setGroups] = useState<GroupKey[]>([
    "moji",
    "bunpou",
    "dokkai",
    "choukai",
  ]);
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
        audio_folder_id:
          audioMode === "folder" && audioFolder ? audioFolder : null,
        include_unverified_keys: unverified,
        include_unleveled: unleveled,
      },
    })
      .then((r) => !cancelled && setAvail(r))
      .catch((e) => {
        if (cancelled) return;
        // Sumber dokumen tanpa dokumen terpilih: tetap ambil data level untuk daftar dokumen
        setAvailError(
          e instanceof Error ? e.message : "Gagal memuat ketersediaan soal",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [
    level,
    source,
    folderIds,
    docId,
    audioMode,
    audioFolder,
    unverified,
    unleveled,
  ]);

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
    () =>
      GROUPS.filter((g) => groups.includes(g.key)).flatMap(
        (g) => g.cats as readonly string[],
      ),
    [groups],
  );
  const bp = avail?.blueprint;

  // Pratinjau bagian: jumlah soal yang akan terambil dan waktunya
  const plan = useMemo(() => {
    if (!avail || !bp) return null;
    const f = SCALE[scale].factor;
    const rows = bp.timed_sections.map((t) => {
      const chosen = t.categories.filter((c) => cats.includes(c));
      const target = chosen.reduce(
        (a, c) => a + Math.max(1, Math.round((bp.target[c] ?? 0) * f)),
        0,
      );
      const got = chosen.reduce(
        (a, c) =>
          a +
          Math.min(
            Math.max(1, Math.round((bp.target[c] ?? 0) * f)),
            avail.by_category[c] ?? 0,
          ),
        0,
      );
      const full = t.categories.reduce((a, c) => a + (bp.target[c] ?? 0), 0);
      return {
        ...t,
        chosen,
        target,
        got,
        minutes: chosen.length
          ? officialMinutes(t.official_minutes, got, full)
          : 0,
      };
    });
    const active = rows.filter((r) => r.got > 0);
    const custom = Number(customMin);
    if (timeMode === "custom" && custom > 0) {
      const weight = active.reduce((a, r) => a + r.official_minutes, 0) || 1;
      for (const r of active)
        r.minutes = Math.max(
          1,
          Math.round((custom * r.official_minutes) / weight),
        );
    }
    return {
      rows,
      total: active.reduce((a, r) => a + r.got, 0),
      target: rows.reduce((a, r) => a + r.target, 0),
      minutes: active.reduce((a, r) => a + r.minutes, 0),
    };
  }, [avail, bp, cats, scale, timeMode, customMin]);

  const inProgress = history?.find((h) => h.status === "in_progress");
  const customInvalid =
    timeMode === "custom" &&
    !(Number(customMin) >= 5 && Number(customMin) <= 300);
  const canStart =
    !busy &&
    !!plan &&
    plan.total >= 10 &&
    cats.length > 0 &&
    !customInvalid &&
    (source !== "document" || !!docId);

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
          audio_folder_id:
            audioMode === "folder" && audioFolder ? audioFolder : null,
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
      toast.error(
        e instanceof Error ? e.message : "Gagal memulai Mock Examination",
      );
      setBusy(false);
    }
  }

  const done =
    history?.filter(
      (h) => h.status !== "in_progress" && h.status !== "abandoned",
    ) ?? [];
  const passed = done.filter(
    (h) => h.estimated_result?.verdict === "pass",
  ).length;
  const failed = done.filter(
    (h) => h.estimated_result?.verdict === "fail",
  ).length;
  const scores = done.map(scorePct).filter((x): x is number => x !== null);
  const avg = scores.length
    ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
    : null;

  const weekAgo = loadedAt - 7 * 864e5;
  const doneWeek = done.filter(
    (h) => new Date(h.started_at).getTime() >= weekAgo,
  ).length;
  const est = done
    .map((h) => h.estimated_result)
    .filter(
      (e): e is NonNullable<typeof e> =>
        e?.total_estimate !== undefined && !!e?.total_max,
    );
  const sameMax =
    est.length > 0 && est.every((e) => e.total_max === est[0].total_max);
  const avgEst = sameMax
    ? Math.round(
        est.reduce((a, e) => a + (e.total_estimate ?? 0), 0) / est.length,
      )
    : null;
  const pctOf = (n: number) =>
    done.length
      ? `${((n / done.length) * 100).toLocaleString("id-ID", { maximumFractionDigits: 1, minimumFractionDigits: 1 })}% dari total`
      : "Belum ada ujian";

  return (
    <div className="manabi-glass manabi-omatsuri manabi-samurai relative">
      <SceneBackdrop theme="samurai" />
      <VkOrnaments />
      <div className="mx-auto w-full max-w-[1440px] pb-8">
        {/* Hero gaya Kosakata & Kanji */}
        <header className="pt-20 pb-6 sm:pt-28 lg:pt-[clamp(5rem,9vw,8.5rem)]">
          <div className="flex items-center gap-4">
            <span
              aria-hidden
              className="vk-red grid size-16 shrink-0 place-items-center rounded-2xl text-white sm:size-[76px]"
            >
              <GraduationCap className="size-8 sm:size-9" />
            </span>
            <div className="vk-hero-shadow min-w-0">
              <h1 className="font-serif text-3xl leading-tight font-semibold text-[#2a1a22] sm:text-[42px] dark:text-white">
                Mock Examination
              </h1>
              <p
                lang="ja"
                data-testid="mock-title-ja"
                className="flex items-center gap-3 text-[#a3172a] dark:text-[#ffb3b9]"
              >
                <span className="font-serif-jp text-lg tracking-[0.12em] sm:text-xl">
                  模擬試験
                </span>
                <BrushLine className="h-3 w-24 sm:w-32" />
              </p>
            </div>
          </div>
          <p className="vk-hero-shadow mt-3 max-w-2xl text-sm font-medium text-[#3a2a30] dark:text-white/85">
            Simulasi ujian JLPT N5 sampai N1 dengan bagian dan waktu resmi. Skor
            yang keluar adalah estimasi.
          </p>
        </header>

        {inProgress && (
          <Alert className="bg-card mb-4">
            <Clock />
            <AlertTitle>Ada ujian yang belum selesai</AlertTitle>
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {inProgress.title} · {inProgress.answered}/
                {inProgress.total_questions} dijawab. Jawaban dan sisa waktu
                tersimpan.
              </span>
              <Button size="sm" asChild>
                <Link href={`/mock-exam/session/${inProgress.id}`}>
                  Lanjutkan ujian
                </Link>
              </Button>
            </AlertDescription>
          </Alert>
        )}

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.22fr)_minmax(0,1fr)]">
          {/* ------------------------------------------------ konfigurasi */}
          <section
            className="bg-card min-w-0 rounded-3xl border p-4 sm:p-5"
            aria-labelledby="cfg-title"
          >
            <h2
              id="cfg-title"
              className="mb-4 flex items-center gap-2 text-lg font-bold text-[#a3172a] sm:text-xl dark:text-[#ffb3b9]"
            >
              <ListChecks className="size-5" aria-hidden /> Buat Mock
              Examination Baru
              <span
                lang="ja"
                className="text-muted-foreground text-xs font-medium sm:text-sm"
              >
                (模試作成)
              </span>
            </h2>

            <Step n={1} title="Pilih Level JLPT">
              <div
                role="radiogroup"
                aria-label="Level JLPT"
                className="grid grid-cols-5 gap-2"
              >
                {LEVELS.map((l) => (
                  <button
                    key={l}
                    type="button"
                    role="radio"
                    aria-checked={level === l}
                    onClick={() => pickLevel(l)}
                    className={cn(
                      "rounded-full border py-2.5 text-base font-bold transition-colors sm:text-lg",
                      level === l
                        ? "vk-red border-transparent text-white"
                        : "samurai-soft hover:bg-accent",
                    )}
                  >
                    N{l}
                  </button>
                ))}
              </div>
            </Step>

            <Step n={2} title="Pilih Sumber Soal">
              <div
                role="radiogroup"
                aria-label="Sumber soal"
                className="grid gap-2 sm:grid-cols-3"
              >
                {SOURCES.map((s) => (
                  <button
                    key={s.value}
                    type="button"
                    role="radio"
                    aria-checked={source === s.value}
                    onClick={() => setSource(s.value)}
                    className={cn(
                      "flex items-start gap-2 rounded-xl border p-3 text-left transition-colors",
                      source === s.value
                        ? "border-primary/60 bg-[#fdeeea] dark:bg-accent"
                        : "samurai-soft hover:bg-accent/60",
                    )}
                  >
                    <span
                      className={cn(
                        "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border-2",
                        source === s.value
                          ? "border-primary"
                          : "border-muted-foreground/50",
                      )}
                      aria-hidden
                    >
                      {source === s.value && (
                        <span className="bg-primary size-2 rounded-full" />
                      )}
                    </span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 text-sm font-semibold">
                        <s.icon className="size-4" aria-hidden /> {s.title}
                      </span>
                      <span className="text-muted-foreground mt-1 block text-xs">
                        {s.desc}
                      </span>
                    </span>
                  </button>
                ))}
              </div>

              {source === "bank" && (
                <div className="mt-3">
                  <p className="text-muted-foreground mb-2 text-xs">
                    Folder level N{level}. Kosongkan untuk memakai semua folder
                    N{level}.
                  </p>
                  {!avail ? (
                    <Skeleton className="h-8 w-2/3" />
                  ) : avail.folders.length === 0 ? (
                    <p className="text-sm">
                      Belum ada folder berlevel N{level}.{" "}
                      <Link
                        href="/questions"
                        className="text-primary underline"
                      >
                        Atur level folder di Question Bank
                      </Link>
                    </p>
                  ) : (
                    <div
                      className="flex flex-wrap gap-2"
                      aria-label="Folder Question Bank"
                    >
                      {avail.folders.map((f) => {
                        const on = folderIds.includes(f.id);
                        return (
                          <button
                            key={f.id}
                            type="button"
                            aria-pressed={on}
                            onClick={() =>
                              setFolderIds((x) =>
                                on ? x.filter((i) => i !== f.id) : [...x, f.id],
                              )
                            }
                            className={cn(
                              "flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors",
                              on
                                ? "border-primary bg-primary text-primary-foreground"
                                : "bg-background/80 hover:bg-accent",
                            )}
                          >
                            <Folder className="size-3.5" aria-hidden /> {f.name}
                            <span className="tabular-nums opacity-80">
                              · {f.questions}
                            </span>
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
                    Dokumen import (soal level N{level})
                  </Label>
                  <NativeSelect
                    id="mock-doc"
                    value={docId}
                    onChange={(e) => setDocId(e.target.value)}
                    className="w-full"
                  >
                    <option value="">Pilih dokumen</option>
                    {avail?.documents.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.filename} {d.folder_name ? `(${d.folder_name})` : ""}{" "}
                        · {d.questions} soal
                      </option>
                    ))}
                  </NativeSelect>
                  {avail && avail.documents.length === 0 && (
                    <p className="text-muted-foreground text-xs">
                      Belum ada dokumen dengan soal N{level} berkunci.{" "}
                      <Link href="/import" className="text-primary underline">
                        Import dokumen
                      </Link>
                    </p>
                  )}
                </div>
              )}
              {source === "auto" && (
                <p className="text-muted-foreground mt-3 text-xs">
                  AI Agent tidak membuat soal atau kunci baru. Ia memilih soal
                  berkunci level N{level} dari Question Bank dan dokumen import,
                  mendahulukan soal yang terakhir salah, jatuh tempo SRS, lalu
                  yang belum pernah dikerjakan.
                </p>
              )}
            </Step>

            <Step n={3} title="Pengaturan Ujian">
              <div className="grid gap-3 md:grid-cols-3">
                <SubPanel
                  icon={<ListChecks className="size-4" />}
                  title="Format Ujian"
                >
                  {GROUPS.map((g) => {
                    const on = groups.includes(g.key);
                    return (
                      <label
                        key={g.key}
                        className="flex cursor-pointer items-center gap-2 py-1 text-sm"
                      >
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() =>
                            setGroups((x) =>
                              on ? x.filter((k) => k !== g.key) : [...x, g.key],
                            )
                          }
                          className="accent-primary size-4"
                        />
                        <span
                          lang="ja"
                          className="font-medium whitespace-nowrap"
                        >
                          {g.ja}
                        </span>
                        <span className="text-muted-foreground text-xs">
                          {g.id}
                        </span>
                      </label>
                    );
                  })}
                </SubPanel>
                <SubPanel
                  icon={<Clock className="size-4" />}
                  title="Waktu Ujian"
                >
                  <label className="flex cursor-pointer items-center gap-2 py-1 text-sm">
                    <input
                      type="radio"
                      name="time"
                      checked={timeMode === "official"}
                      onChange={() => setTimeMode("official")}
                      className="accent-primary size-4"
                    />
                    Sesuai JLPT resmi ({bp ? bp.official_total_minutes : "..."}{" "}
                    menit)
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 py-1 text-sm">
                    <input
                      type="radio"
                      name="time"
                      checked={timeMode === "custom"}
                      onChange={() => setTimeMode("custom")}
                      className="accent-primary size-4"
                    />
                    Kustom
                    <Input
                      id="custom-minutes"
                      aria-label="Waktu kustom dalam menit"
                      type="number"
                      min={5}
                      max={300}
                      placeholder="menit"
                      value={customMin}
                      onFocus={() => setTimeMode("custom")}
                      onChange={(e) => setCustomMin(e.target.value)}
                      className="h-8 w-20"
                    />
                  </label>
                  {customInvalid && (
                    <p className="text-destructive text-xs">
                      Isi 5 sampai 300 menit.
                    </p>
                  )}
                  <p className="text-muted-foreground mt-1 text-xs">
                    Timer terpisah per bagian, sesuai struktur ujian.
                  </p>
                </SubPanel>
                <SubPanel
                  icon={<Headphones className="size-4" />}
                  title="Audio Choukai (聴解)"
                >
                  <label className="flex cursor-pointer items-center gap-2 py-1 text-sm">
                    <input
                      type="radio"
                      name="audio"
                      checked={audioMode === "linked"}
                      onChange={() => setAudioMode("linked")}
                      className="accent-primary size-4"
                    />
                    Audio yang tertaut di soal
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 py-1 text-sm">
                    <input
                      type="radio"
                      name="audio"
                      checked={audioMode === "folder"}
                      onChange={() => setAudioMode("folder")}
                      className="accent-primary size-4"
                    />
                    Hanya dari folder audio
                  </label>
                  {audioMode === "folder" && (
                    <NativeSelect
                      aria-label="Folder audio Media Library"
                      value={audioFolder}
                      onChange={(e) => setAudioFolder(e.target.value)}
                      className="mt-1 w-full"
                    >
                      <option value="">Pilih folder</option>
                      {avail?.audio_folders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name} · {f.questions} audio
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                  <Link
                    href="/media/chokai"
                    className="text-primary mt-1 inline-flex items-center gap-1 text-xs underline"
                  >
                    Import audio di Media Library{" "}
                    <ChevronRight className="size-3" />
                  </Link>
                </SubPanel>
              </div>
            </Step>

            <div className="samurai-soft mb-4 flex items-start gap-3 rounded-xl p-3">
              <Switch
                id="mock-ai"
                checked={aiAnalysis}
                onCheckedChange={setAiAnalysis}
                className="mt-0.5"
              />
              <div>
                <Label htmlFor="mock-ai" className="font-semibold">
                  Koreksi &amp; Analisis oleh AI Agent
                </Label>
                <p className="text-muted-foreground text-xs">
                  Koreksi memakai kunci jawaban yang tersimpan, bukan tebakan
                  AI. Setelah ujian selesai, AI menulis analisis kategori
                  terlemah dan rekomendasi belajar. Lulus (合格) atau tidak
                  (不合格) dihitung oleh sistem sebagai estimasi.
                </p>
              </div>
            </div>

            {(availError ||
              (avail &&
                (avail.listening_without_audio > 0 ||
                  (avail.unleveled > 0 && !unleveled)))) && (
              <div className="mb-4 space-y-1 text-xs">
                {availError && <p className="text-destructive">{availError}</p>}
                {avail &&
                  avail.listening_without_audio > 0 &&
                  cats.includes("listening") && (
                    <p className="flex items-start gap-1.5 text-amber-700 dark:text-amber-400">
                      <AlertTriangle
                        className="mt-0.5 size-3.5 shrink-0"
                        aria-hidden
                      />
                      {avail.listening_without_audio} soal 聴解 belum punya
                      audio dan tidak ikut. Tautkan audionya di Question Bank.
                    </p>
                  )}
                {avail && avail.unleveled > 0 && !unleveled && (
                  <p className="text-muted-foreground flex items-start gap-1.5">
                    <AlertTriangle
                      className="mt-0.5 size-3.5 shrink-0"
                      aria-hidden
                    />
                    {avail.unleveled} soal berkunci ada di folder tanpa level
                    dan tidak ikut agar level tidak tercampur.
                  </p>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setAdvanced((v) => !v)}
              aria-expanded={advanced}
              className="mb-3 flex items-center gap-1.5 text-sm font-semibold"
            >
              <Settings2 className="size-4" aria-hidden /> Opsi Lanjutan
              <ChevronDown
                className={cn(
                  "size-4 transition-transform",
                  advanced && "rotate-180",
                )}
                aria-hidden
              />
            </button>
            <Button
              onClick={start}
              disabled={!canStart}
              className="samurai-primary relative h-12 w-full overflow-hidden rounded-full text-base font-bold"
            >
              <Seigaiha className="pointer-events-none absolute -bottom-1 left-0 h-[46px] w-[120px] opacity-25" />
              <Seigaiha className="pointer-events-none absolute right-0 -bottom-1 h-[46px] w-[120px] -scale-x-100 opacity-25" />
              {busy ? <Loader2 className="animate-spin" /> : <Play />} Mulai
              Mock Examination
            </Button>
            {plan && plan.total < 10 && (
              <p className="text-muted-foreground mt-2 text-right text-xs">
                Butuh minimal 10 soal berkunci. Tersedia {plan.total} untuk
                pilihan ini.
              </p>
            )}

            {advanced && (
              <div className="samurai-soft mt-3 grid gap-3 rounded-xl p-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="mock-scale" className="text-xs">
                    Ukuran ujian
                  </Label>
                  <NativeSelect
                    id="mock-scale"
                    value={scale}
                    onChange={(e) => setScale(e.target.value as Scale)}
                    className="w-full"
                  >
                    {(Object.keys(SCALE) as Scale[]).map((k) => (
                      <option key={k} value={k}>
                        {SCALE[k].label} ({Math.round(SCALE[k].factor * 100)}%
                        target)
                      </option>
                    ))}
                  </NativeSelect>
                </div>
                <label className="flex items-start gap-2 text-xs">
                  <Switch
                    checked={unverified}
                    onCheckedChange={setUnverified}
                    aria-label="Ikutkan kunci saran AI"
                  />
                  <span>
                    <span className="font-semibold">
                      Ikutkan kunci saran AI
                    </span>
                    <span className="text-muted-foreground block">
                      Belum diverifikasi, estimasi bisa kurang akurat.
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-2 text-xs">
                  <Switch
                    checked={unleveled}
                    onCheckedChange={setUnleveled}
                    aria-label="Ikutkan soal tanpa level"
                  />
                  <span>
                    <span className="font-semibold">
                      Ikutkan soal tanpa level
                    </span>
                    <span className="text-muted-foreground block">
                      Soal di folder tanpa level bisa tercampur level lain.
                    </span>
                  </span>
                </label>
              </div>
            )}
          </section>

          {/* ------------------------------------------------ kolom kanan: format dan riwayat, tinggi sama */}
          <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-rows-2">
            <section
              className="bg-card flex min-h-0 flex-col rounded-3xl border p-4 sm:p-5"
              aria-labelledby="fmt-title"
              data-testid="format-panel"
            >
              <h2
                id="fmt-title"
                className="mb-3 flex items-center gap-2 text-lg font-bold text-[#a3172a] dark:text-[#ffb3b9]"
              >
                <ListChecks className="size-5" aria-hidden /> Format Ujian JLPT
                N{level}
                <span
                  lang="ja"
                  className="text-muted-foreground text-xs font-medium sm:text-sm"
                >
                  (試験形式)
                </span>
              </h2>
              {!plan || !bp ? (
                <Skeleton className="h-40 w-full" />
              ) : (
                <div className="min-h-0 flex-1 overflow-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-muted-foreground bg-[#f4e6dc]/70 text-left text-xs dark:bg-white/5">
                        <th className="rounded-l-lg px-2 py-2 font-semibold">
                          Bagian
                        </th>
                        <th className="py-2 text-right font-semibold">Soal</th>
                        <th className="rounded-r-lg px-2 py-2 text-right font-semibold">
                          Waktu
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {plan.rows.map((r) => (
                        <tr
                          key={r.key}
                          className={cn(
                            "border-t border-black/5 dark:border-white/10",
                            !r.chosen.length && "opacity-45",
                          )}
                        >
                          <td className="px-2 py-2" lang="ja">
                            <span className="text-[13px] leading-tight font-medium">
                              {r.title}
                            </span>
                          </td>
                          <td
                            className={cn(
                              "py-2 text-right tabular-nums",
                              r.got < r.target &&
                                "font-semibold text-[#b8743a] dark:text-amber-300",
                            )}
                          >
                            {r.chosen.length ? `${r.got}/${r.target}` : "-"}
                          </td>
                          <td className="px-2 py-2 text-right tabular-nums">
                            {r.chosen.length && r.got
                              ? `${r.minutes} menit`
                              : `(${r.official_minutes} menit)`}
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-[#f9dcd7] font-bold text-[#a3172a] dark:bg-accent dark:text-[#ffb3b9]">
                        <td className="rounded-l-lg px-2 py-2">Total</td>
                        <td className="py-2 text-right tabular-nums">
                          {plan.total} soal
                        </td>
                        <td className="rounded-r-lg px-2 py-2 text-right tabular-nums">
                          {plan.minutes} menit
                        </td>
                      </tr>
                    </tbody>
                  </table>
                  <p className="text-muted-foreground mt-2 text-xs">
                    Lulus: total ≥ {bp.pass_total}/{bp.total_max} dan tiap
                    bagian skor ≥{" "}
                    {bp.scoring_sections.map((s) => `${s.min}`).join("/")} (
                    {bp.scoring_sections
                      .map((s) => s.title.replace(/（.*）/, ""))
                      .join(", ")}
                    ). Jumlah soal adalah target simulasi MANABI, bukan angka
                    resmi. Waktu resmi disesuaikan bila soal kurang.
                  </p>
                </div>
              )}
            </section>

            <section
              className="bg-card flex min-h-0 flex-col rounded-3xl border p-4 sm:p-5"
              aria-labelledby="hist-title"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2
                  id="hist-title"
                  className="flex items-center gap-2 text-lg font-bold text-[#a3172a] dark:text-[#ffb3b9]"
                >
                  <History className="size-5" aria-hidden /> Riwayat Mock
                  Examination
                  <span
                    lang="ja"
                    className="text-muted-foreground text-xs font-medium sm:text-sm"
                  >
                    (受験履歴)
                  </span>
                </h2>
                {history && history.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setAllOpen(true)}
                    className="flex shrink-0 items-center gap-1 rounded-full bg-white/85 px-3.5 py-1.5 text-xs font-bold whitespace-nowrap text-[#a3172a] shadow-sm hover:bg-white dark:bg-white/10 dark:text-[#ffb3b9]"
                  >
                    Lihat Semua <ArrowRight className="size-3.5" />
                  </button>
                )}
              </div>
              <div
                className="relative min-h-0 flex-1 overflow-auto"
                data-testid="mock-history"
              >
                <HistoryList
                  items={history}
                  error={historyError}
                  onRetry={loadHistory}
                  limit={3}
                />
              </div>
            </section>
          </div>
        </div>

        <section
          aria-label="Statistik mock exam"
          className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4"
        >
          <Stat
            icon={<ClipboardList className="size-6" />}
            tone=""
            label="Total Mock Exam"
            value={history ? String(done.length) : null}
            sub={`+ ${doneWeek} minggu ini`}
            subTone={doneWeek ? "text-[#4f7f58]" : undefined}
          />
          <Stat
            icon={<CircleCheck className="size-6" />}
            tone=""
            label="Lulus (合格)"
            value={history ? String(passed) : null}
            sub={pctOf(passed)}
            subTone="text-[#4f7f58]"
          />
          <Stat
            icon={<CircleX className="size-6" />}
            tone=""
            label="Tidak Lulus (不合格)"
            value={history ? String(failed) : null}
            sub={pctOf(failed)}
            subTone="text-[#bd252d]"
          />
          <Stat
            icon={<BarChart3 className="size-6" />}
            tone=""
            label="Rata-rata Skor"
            value={
              history
                ? avgEst !== null
                  ? `${avgEst} / ${est[0].total_max}`
                  : avg === null
                    ? "-"
                    : `${avg}%`
                : null
            }
            sub={
              avg === null
                ? "Belum ada skor"
                : `${avg.toLocaleString("id-ID")}% (Estimasi)`
            }
            subTone="text-[#4f7f58]"
          />
        </section>
      </div>

      <Dialog open={allOpen} onOpenChange={setAllOpen}>
        <DialogContent className="max-h-[80vh] overflow-auto">
          <DialogHeader>
            <DialogTitle>Semua Riwayat Mock Examination</DialogTitle>
            <DialogDescription>
              Skor adalah estimasi MANABI, bukan skor resmi JLPT.
            </DialogDescription>
          </DialogHeader>
          <HistoryList
            items={history}
            error={historyError}
            onRetry={loadHistory}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function scorePct(h: SessionBrief): number | null {
  const e = h.estimated_result;
  if (e?.total_estimate !== undefined && e.total_max)
    return Math.round((e.total_estimate / e.total_max) * 100);
  if (h.correct_count !== null && h.total_questions)
    return Math.round((h.correct_count / h.total_questions) * 100);
  return null;
}

const SOURCE_LABEL: Record<string, { label: string; icon: typeof Folder }> = {
  bank: { label: "Question Bank", icon: Folder },
  auto: { label: "Otomatis (AI)", icon: Bot },
  document: { label: "Dokumen Import", icon: FileText },
};

function HistoryList({
  items,
  error,
  onRetry,
  limit,
}: {
  items: SessionBrief[] | null;
  error: boolean;
  onRetry: () => void;
  limit?: number;
}) {
  if (items === null) return <Skeleton className="h-32 w-full" />;
  if (error)
    return (
      <p className="text-sm">
        Gagal memuat riwayat.{" "}
        <button
          type="button"
          className="text-primary underline"
          onClick={onRetry}
        >
          Coba lagi
        </button>
      </p>
    );
  if (!items.length)
    return (
      <p className="text-muted-foreground text-sm">
        Belum pernah mengerjakan Mock Examination.
      </p>
    );
  return (
    <table className="w-full min-w-[500px] text-left text-[12.5px]">
      <thead>
        <tr className="text-muted-foreground bg-[#f4e6dc]/70 text-xs dark:bg-white/5">
          <th className="rounded-l-lg px-2 py-2 font-semibold">Tanggal</th>
          <th className="px-2 py-2 font-semibold">Level</th>
          <th className="px-2 py-2 font-semibold">Jenis Ujian</th>
          <th className="px-2 py-2 text-right font-semibold">Skor</th>
          <th className="px-2 py-2 font-semibold">Status</th>
          <th className="rounded-r-lg px-2 py-2 text-right font-semibold">
            Aksi
          </th>
        </tr>
      </thead>
      <tbody>
        {(limit ? items.slice(0, limit) : items).map((h) => {
          const e = h.estimated_result;
          const lvl =
            h.level ?? e?.level ?? Number(/N(\d)/.exec(h.title)?.[1] ?? 1);
          const pct = scorePct(h);
          const src = h.source ? SOURCE_LABEL[h.source] : undefined;
          const verdict =
            h.status === "in_progress"
              ? { t: "Berjalan", c: "bg-[#e3e8f1] text-[#5a6f93]", icon: Clock }
              : h.status === "abandoned"
                ? {
                    t: "Ditinggal",
                    c: "bg-muted text-muted-foreground",
                    icon: null,
                  }
                : e?.verdict === "pass"
                  ? {
                      t: "Lulus",
                      c: "bg-[#e3efe1] text-[#4f7f58]",
                      icon: CircleCheck,
                    }
                  : e?.verdict === "fail"
                    ? {
                        t: "Tidak Lulus",
                        c: "bg-[#f6e1dc] text-[#bd252d]",
                        icon: CircleX,
                      }
                    : {
                        t: "Belum pasti",
                        c: "bg-muted text-muted-foreground",
                        icon: null,
                      };
          const ja =
            e?.verdict === "pass"
              ? "合格"
              : e?.verdict === "fail"
                ? "不合格"
                : undefined;
          return (
            <tr
              key={h.id}
              className="border-b border-[rgb(241_214_203/0.14)] last:border-b-0 dark:border-white/10"
            >
              <td className="px-2 py-2.5 whitespace-nowrap">
                {new Date(h.started_at).toLocaleString("id-ID", {
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </td>
              <td className="px-2 py-2.5">
                <span className="rounded-md bg-[#f9dcd7] px-2 py-0.5 text-xs font-bold text-[#a3172a] dark:bg-accent dark:text-[#ffb3b9]">
                  N{lvl}
                </span>
              </td>
              <td className="px-2 py-2.5 whitespace-nowrap">
                {src ? (
                  <span className="inline-flex items-center gap-1.5">
                    <src.icon
                      className="text-muted-foreground size-4"
                      aria-hidden
                    />{" "}
                    {src.label}
                  </span>
                ) : (
                  <span className="text-muted-foreground">{h.title}</span>
                )}
              </td>
              <td className="px-2 py-2.5 text-right font-semibold whitespace-nowrap tabular-nums">
                {e?.total_estimate !== undefined && e.total_max
                  ? `${e.total_estimate} / ${e.total_max}`
                  : h.status === "in_progress"
                    ? `${h.answered}/${h.total_questions} dijawab`
                    : pct !== null
                      ? `${pct}%`
                      : "-"}
              </td>
              <td className="px-2 py-2.5">
                <span
                  title={ja}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap",
                    verdict.c,
                  )}
                >
                  {verdict.icon && (
                    <verdict.icon className="size-3.5" aria-hidden />
                  )}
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
                    aria-label={
                      h.status === "in_progress"
                        ? "Lanjutkan ujian"
                        : "Lihat hasil ujian"
                    }
                    title={
                      h.status === "in_progress"
                        ? "Lanjutkan ujian"
                        : "Lihat hasil ujian"
                    }
                    className="text-muted-foreground grid size-8 place-items-center rounded-lg hover:bg-[#f9dcd7] hover:text-[#a3172a]"
                  >
                    <Eye className="size-[17px]" />
                  </Link>
                  {h.status !== "in_progress" && h.status !== "abandoned" && (
                    <Link
                      href={`/mock-exam/session/${h.id}#analisis`}
                      aria-label="Lihat analisis per bagian"
                      title="Lihat analisis per bagian"
                      className="text-muted-foreground grid size-8 place-items-center rounded-lg hover:bg-[#f9dcd7] hover:text-[#a3172a]"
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

function Step({
  n,
  title,
  children,
}: {
  n: number;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mb-4">
      <h3 className="mb-2.5 flex items-center gap-2 font-semibold text-[#a3172a] dark:text-[#ffb3b9]">
        <span
          className="samurai-primary grid size-6 place-items-center rounded-full text-xs font-bold text-white"
          aria-hidden
        >
          {n}
        </span>
        {title}
      </h3>
      {children}
    </div>
  );
}

function SubPanel({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="samurai-soft rounded-xl p-3">
      <p className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold">
        {icon} {title}
      </p>
      {children}
    </div>
  );
}

function Stat({
  icon,
  tone,
  label,
  value,
  sub,
  subTone,
}: {
  icon: React.ReactNode;
  tone: string;
  label: string;
  value: string | null;
  sub?: string;
  subTone?: string;
}) {
  return (
    <div className="bg-card flex min-h-[96px] items-center gap-3 rounded-2xl border p-3.5 sm:gap-4 sm:p-5">
      <span
        className={cn(
          "grid size-11 shrink-0 place-items-center rounded-xl bg-white/85 text-[#bd252d] shadow-sm sm:size-12 dark:bg-white/10 dark:text-[#ff8f99]",
          tone,
        )}
        aria-hidden
      >
        {icon}
      </span>
      <div className="min-w-0">
        <p className="text-muted-foreground text-xs leading-tight sm:text-sm">
          {label}
        </p>
        {value === null ? (
          <Skeleton className="mt-1 h-7 w-12" />
        ) : (
          <>
            <p className="text-xl font-bold tabular-nums sm:text-[26px]">
              {value}
            </p>
            {sub && (
              <p
                className={cn(
                  "text-muted-foreground text-[11px] font-semibold sm:text-xs",
                  subTone,
                )}
              >
                {sub}
              </p>
            )}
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
      for (const r of [14, 10, 6])
        arcs.push(
          <path
            key={`${row}-${col}-${r}`}
            d={`M${cx - r} ${cy} a${r} ${r} 0 0 1 ${r * 2} 0`}
          />,
        );
    }
  return (
    <svg
      viewBox="0 0 120 46"
      className={className}
      fill="none"
      stroke="white"
      strokeWidth="1.3"
      aria-hidden
    >
      {arcs}
    </svg>
  );
}
