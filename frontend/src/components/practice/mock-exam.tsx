"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  BarChart3,
  Bot,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleX,
  ClipboardList,
  Clock,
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
  { key: "moji", ja: "文字・語彙", id: "Kanji & Kosakata", cats: ["kanji", "vocabulary"] },
  { key: "bunpou", ja: "文法", id: "Grammar", cats: ["grammar"] },
  { key: "dokkai", ja: "読解", id: "Reading", cats: ["reading"] },
  { key: "choukai", ja: "聴解", id: "Listening", cats: ["listening"] },
] as const;
type GroupKey = (typeof GROUPS)[number]["key"];

const SOURCES: { value: Source; title: string; desc: string; icon: typeof Folder }[] = [
  { value: "bank", title: "Question Bank", desc: "Soal berkunci dari folder bank soal sesuai level.", icon: Folder },
  { value: "auto", title: "Otomatis (AI Agent)", desc: "Dipilih otomatis dari bank & dokumen, kategori lemah diutamakan.", icon: Bot },
  { value: "document", title: "Dokumen Import", desc: "Hanya soal dari satu dokumen yang sudah diimport.", icon: FileText },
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
        audio_folder_id: audioMode === "folder" && audioFolder ? audioFolder : null,
        include_unverified_keys: unverified,
        include_unleveled: unleveled,
      },
    })
      .then((r) => !cancelled && setAvail(r))
      .catch((e) => {
        if (cancelled) return;
        // Sumber dokumen tanpa dokumen terpilih: tetap ambil data level untuk daftar dokumen
        setAvailError(e instanceof Error ? e.message : "Gagal memuat ketersediaan soal");
      });
    return () => {
      cancelled = true;
    };
  }, [level, source, folderIds, docId, audioMode, audioFolder, unverified, unleveled]);

  function loadHistory() {
    setHistoryError(false);
    api("/practice/sessions?limit=100", sessionBriefSchema.array())
      .then((r) => setHistory(r.filter((s) => s.mode === "mock")))
      .catch(() => {
        setHistory([]);
        setHistoryError(true);
      });
  }
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(loadHistory, []);

  const cats = useMemo(() => GROUPS.filter((g) => groups.includes(g.key)).flatMap((g) => g.cats as readonly string[]), [groups]);
  const bp = avail?.blueprint;

  // Pratinjau bagian: jumlah soal yang akan terambil dan waktunya
  const plan = useMemo(() => {
    if (!avail || !bp) return null;
    const f = SCALE[scale].factor;
    const rows = bp.timed_sections.map((t) => {
      const chosen = t.categories.filter((c) => cats.includes(c));
      const target = chosen.reduce((a, c) => a + Math.max(1, Math.round((bp.target[c] ?? 0) * f)), 0);
      const got = chosen.reduce(
        (a, c) => a + Math.min(Math.max(1, Math.round((bp.target[c] ?? 0) * f)), avail.by_category[c] ?? 0),
        0,
      );
      const full = t.categories.reduce((a, c) => a + (bp.target[c] ?? 0), 0);
      return { ...t, chosen, target, got, minutes: chosen.length ? officialMinutes(t.official_minutes, got, full) : 0 };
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
      toast.error(e instanceof Error ? e.message : "Gagal memulai Mock Examination");
      setBusy(false);
    }
  }

  const done = history?.filter((h) => h.status !== "in_progress" && h.status !== "abandoned") ?? [];
  const passed = done.filter((h) => h.estimated_result?.verdict === "pass").length;
  const failed = done.filter((h) => h.estimated_result?.verdict === "fail").length;
  const scores = done.map(scorePct).filter((x): x is number => x !== null);
  const avg = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;

  return (
    <div className="manabi-glass manabi-samurai">
      <SceneBackdrop theme="samurai" />
      <div className="w-full max-w-[1100px]">
        <header className="mb-4 inline-flex max-w-full items-start gap-3 rounded-2xl bg-[rgb(55_25_25/0.62)] px-5 py-4 text-white shadow-[0_10px_30px_rgb(40_16_16/0.2)] backdrop-blur-md sm:px-6 dark:bg-[rgb(18_12_14/0.66)]">
          <GraduationCap className="mt-1 size-8 shrink-0 sm:size-9" aria-hidden />
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Mock Examination</h1>
            <p className="mt-1 text-sm text-white/90">
              Simulasi ujian JLPT N5 sampai N1 dengan bagian dan waktu resmi. Skor yang keluar adalah estimasi.
            </p>
          </div>
        </header>

        <section aria-label="Statistik mock exam" className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat icon={<ClipboardList className="size-6" />} tone="bg-[#fdf0d5] text-[#b7791f]" label="Total Mock Exam" value={history ? String(done.length) : null} />
          <Stat icon={<CircleCheck className="size-6" />} tone="bg-[#dcf5e4] text-[#1f8a4c]" label="Lulus (合格)" value={history ? String(passed) : null} />
          <Stat icon={<CircleX className="size-6" />} tone="bg-[#fde2e4] text-[#c52238]" label="Tidak Lulus (不合格)" value={history ? String(failed) : null} />
          <Stat icon={<BarChart3 className="size-6" />} tone="bg-[#e0ebfd] text-[#2f62c9]" label="Rata-rata Skor" value={history ? (avg === null ? "-" : `${avg}%`) : null} />
        </section>

        {inProgress && (
          <Alert className="bg-card mb-4">
            <Clock />
            <AlertTitle>Ada ujian yang belum selesai</AlertTitle>
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {inProgress.title} · {inProgress.answered}/{inProgress.total_questions} dijawab. Jawaban dan sisa waktu tersimpan.
              </span>
              <Button size="sm" asChild>
                <Link href={`/mock-exam/session/${inProgress.id}`}>Lanjutkan ujian</Link>
              </Button>
            </AlertDescription>
          </Alert>
        )}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          {/* ------------------------------------------------ konfigurasi */}
          <section className="bg-card rounded-2xl border p-4 sm:p-6" aria-labelledby="cfg-title">
            <h2 id="cfg-title" className="mb-5 flex items-center gap-2 text-lg font-bold sm:text-xl">
              <ListChecks className="size-5" aria-hidden /> Buat Mock Examination Baru
            </h2>

            <Step n={1} title="Pilih Level JLPT">
              <div role="radiogroup" aria-label="Level JLPT" className="grid grid-cols-5 gap-2">
                {LEVELS.map((l) => (
                  <button
                    key={l}
                    type="button"
                    role="radio"
                    aria-checked={level === l}
                    onClick={() => pickLevel(l)}
                    className={cn(
                      "rounded-xl border py-2.5 text-base font-bold transition-colors sm:text-lg",
                      level === l ? "samurai-primary border-transparent text-white" : "bg-background/80 hover:bg-accent",
                    )}
                  >
                    N{l}
                  </button>
                ))}
              </div>
            </Step>

            <Step n={2} title="Pilih Sumber Soal">
              <div role="radiogroup" aria-label="Sumber soal" className="grid gap-2 sm:grid-cols-3">
                {SOURCES.map((s) => (
                  <button
                    key={s.value}
                    type="button"
                    role="radio"
                    aria-checked={source === s.value}
                    onClick={() => setSource(s.value)}
                    className={cn(
                      "flex items-start gap-2 rounded-xl border p-3 text-left transition-colors",
                      source === s.value ? "border-primary bg-accent ring-primary ring-1" : "bg-background/70 hover:bg-accent/60",
                    )}
                  >
                    <span
                      className={cn(
                        "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border-2",
                        source === s.value ? "border-primary" : "border-muted-foreground/50",
                      )}
                      aria-hidden
                    >
                      {source === s.value && <span className="bg-primary size-2 rounded-full" />}
                    </span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 text-sm font-semibold">
                        <s.icon className="size-4" aria-hidden /> {s.title}
                      </span>
                      <span className="text-muted-foreground mt-1 block text-xs">{s.desc}</span>
                    </span>
                  </button>
                ))}
              </div>

              {source === "bank" && (
                <div className="mt-3">
                  <p className="text-muted-foreground mb-2 text-xs">
                    Folder level N{level}. Kosongkan untuk memakai semua folder N{level}.
                  </p>
                  {!avail ? (
                    <Skeleton className="h-8 w-2/3" />
                  ) : avail.folders.length === 0 ? (
                    <p className="text-sm">
                      Belum ada folder berlevel N{level}.{" "}
                      <Link href="/questions" className="text-primary underline">
                        Atur level folder di Question Bank
                      </Link>
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2" aria-label="Folder Question Bank">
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
                              on ? "border-primary bg-primary text-primary-foreground" : "bg-background/80 hover:bg-accent",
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
                    Dokumen import (soal level N{level})
                  </Label>
                  <NativeSelect id="mock-doc" value={docId} onChange={(e) => setDocId(e.target.value)} className="w-full">
                    <option value="">Pilih dokumen</option>
                    {avail?.documents.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.filename} {d.folder_name ? `(${d.folder_name})` : ""} · {d.questions} soal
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
                  AI Agent tidak membuat soal atau kunci baru. Ia memilih soal berkunci level N{level} dari Question Bank dan
                  dokumen import, mendahulukan soal yang terakhir salah, jatuh tempo SRS, lalu yang belum pernah dikerjakan.
                </p>
              )}
            </Step>

            <Step n={3} title="Pengaturan Ujian">
              <div className="grid gap-3 md:grid-cols-3">
                <SubPanel icon={<ListChecks className="size-4" />} title="Format Ujian">
                  {GROUPS.map((g) => {
                    const on = groups.includes(g.key);
                    return (
                      <label key={g.key} className="flex cursor-pointer items-center gap-2 py-1 text-sm">
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() => setGroups((x) => (on ? x.filter((k) => k !== g.key) : [...x, g.key]))}
                          className="accent-primary size-4"
                        />
                        <span lang="ja" className="font-medium">
                          {g.ja}
                        </span>
                        <span className="text-muted-foreground text-xs">{g.id}</span>
                      </label>
                    );
                  })}
                </SubPanel>
                <SubPanel icon={<Clock className="size-4" />} title="Waktu Ujian">
                  <label className="flex cursor-pointer items-center gap-2 py-1 text-sm">
                    <input
                      type="radio"
                      name="time"
                      checked={timeMode === "official"}
                      onChange={() => setTimeMode("official")}
                      className="accent-primary size-4"
                    />
                    Sesuai JLPT resmi ({bp ? bp.official_total_minutes : "..."} menit)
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
                  {customInvalid && <p className="text-destructive text-xs">Isi 5 sampai 300 menit.</p>}
                  <p className="text-muted-foreground mt-1 text-xs">Timer terpisah per bagian, sesuai struktur ujian.</p>
                </SubPanel>
                <SubPanel icon={<Headphones className="size-4" />} title="Audio Choukai (聴解)">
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
                  <Link href="/media/chokai" className="text-primary mt-1 inline-flex items-center gap-1 text-xs underline">
                    Import audio di Media Library <ChevronRight className="size-3" />
                  </Link>
                </SubPanel>
              </div>
            </Step>

            <div className="bg-background/60 mb-4 flex items-start gap-3 rounded-xl border p-3">
              <Switch id="mock-ai" checked={aiAnalysis} onCheckedChange={setAiAnalysis} className="mt-0.5" />
              <div>
                <Label htmlFor="mock-ai" className="font-semibold">
                  Koreksi &amp; Analisis oleh AI Agent
                </Label>
                <p className="text-muted-foreground text-xs">
                  Koreksi memakai kunci jawaban yang tersimpan, bukan tebakan AI. Setelah ujian selesai, AI menulis analisis
                  kategori terlemah dan rekomendasi belajar. Lulus (合格) atau tidak (不合格) dihitung oleh sistem sebagai estimasi.
                </p>
              </div>
            </div>

            {(availError || (avail && (avail.listening_without_audio > 0 || (avail.unleveled > 0 && !unleveled)))) && (
              <div className="mb-4 space-y-1 text-xs">
                {availError && <p className="text-destructive">{availError}</p>}
                {avail && avail.listening_without_audio > 0 && cats.includes("listening") && (
                  <p className="flex items-start gap-1.5 text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    {avail.listening_without_audio} soal 聴解 belum punya audio dan tidak ikut. Tautkan audionya di Question Bank.
                  </p>
                )}
                {avail && avail.unleveled > 0 && !unleveled && (
                  <p className="text-muted-foreground flex items-start gap-1.5">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    {avail.unleveled} soal berkunci ada di folder tanpa level dan tidak ikut agar level tidak tercampur.
                  </p>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setAdvanced((v) => !v)}
                aria-expanded={advanced}
                className="flex items-center gap-1.5 text-sm font-semibold"
              >
                <Settings2 className="size-4" aria-hidden /> Opsi Lanjutan
                <ChevronDown className={cn("size-4 transition-transform", advanced && "rotate-180")} aria-hidden />
              </button>
              <Button onClick={start} disabled={!canStart} className="samurai-primary h-11 rounded-xl px-6 text-base font-bold">
                {busy ? <Loader2 className="animate-spin" /> : <Play />} Mulai Mock Examination
              </Button>
            </div>
            {plan && plan.total < 10 && (
              <p className="text-muted-foreground mt-2 text-right text-xs">
                Butuh minimal 10 soal berkunci. Tersedia {plan.total} untuk pilihan ini.
              </p>
            )}

            {advanced && (
              <div className="bg-background/60 mt-3 grid gap-3 rounded-xl border p-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="mock-scale" className="text-xs">
                    Ukuran ujian
                  </Label>
                  <NativeSelect id="mock-scale" value={scale} onChange={(e) => setScale(e.target.value as Scale)} className="w-full">
                    {(Object.keys(SCALE) as Scale[]).map((k) => (
                      <option key={k} value={k}>
                        {SCALE[k].label} ({Math.round(SCALE[k].factor * 100)}% target)
                      </option>
                    ))}
                  </NativeSelect>
                </div>
                <label className="flex items-start gap-2 text-xs">
                  <Switch checked={unverified} onCheckedChange={setUnverified} aria-label="Ikutkan kunci saran AI" />
                  <span>
                    <span className="font-semibold">Ikutkan kunci saran AI</span>
                    <span className="text-muted-foreground block">Belum diverifikasi, estimasi bisa kurang akurat.</span>
                  </span>
                </label>
                <label className="flex items-start gap-2 text-xs">
                  <Switch checked={unleveled} onCheckedChange={setUnleveled} aria-label="Ikutkan soal tanpa level" />
                  <span>
                    <span className="font-semibold">Ikutkan soal tanpa level</span>
                    <span className="text-muted-foreground block">Soal di folder tanpa level bisa tercampur level lain.</span>
                  </span>
                </label>
              </div>
            )}
          </section>

          {/* ------------------------------------------------ kolom kanan: format dan riwayat, tinggi sama */}
          <div className="grid gap-4 lg:grid-rows-2">
            <section className="bg-card flex min-h-0 flex-col rounded-2xl border p-4" aria-labelledby="fmt-title" data-testid="format-panel">
              <h2 id="fmt-title" className="mb-3 flex items-center gap-2 font-bold">
                <ListChecks className="size-5" aria-hidden /> Format Ujian JLPT N{level}
              </h2>
              {!plan || !bp ? (
                <Skeleton className="h-40 w-full" />
              ) : (
                <div className="min-h-0 flex-1 overflow-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-muted-foreground text-left text-xs">
                        <th className="py-1 font-semibold">Bagian</th>
                        <th className="py-1 text-right font-semibold">Soal</th>
                        <th className="py-1 text-right font-semibold">Waktu</th>
                      </tr>
                    </thead>
                    <tbody>
                      {plan.rows.map((r) => (
                        <tr key={r.key} className={cn("border-t border-black/5 dark:border-white/10", !r.chosen.length && "opacity-45")}>
                          <td className="py-2 pr-2" lang="ja">
                            <span className="text-xs leading-tight font-medium">{r.title}</span>
                          </td>
                          <td className={cn("py-2 text-right tabular-nums", r.got < r.target && "text-amber-700 dark:text-amber-400")}>
                            {r.chosen.length ? `${r.got}/${r.target}` : "-"}
                          </td>
                          <td className="py-2 text-right tabular-nums">
                            {r.chosen.length && r.got ? `${r.minutes} mnt` : `(${r.official_minutes})`}
                          </td>
                        </tr>
                      ))}
                      <tr className="bg-accent/80 font-bold">
                        <td className="rounded-l-lg px-2 py-2">Total</td>
                        <td className="py-2 text-right tabular-nums">{plan.total} soal</td>
                        <td className="rounded-r-lg px-2 py-2 text-right tabular-nums">{plan.minutes} mnt</td>
                      </tr>
                    </tbody>
                  </table>
                  <p className="text-muted-foreground mt-2 text-xs">
                    Lulus: total ≥ {bp.pass_total}/{bp.total_max} dan tiap bagian skor ≥{" "}
                    {bp.scoring_sections.map((s) => `${s.min}`).join("/")} (
                    {bp.scoring_sections.map((s) => s.title.replace(/（.*）/, "")).join(", ")}). Jumlah soal adalah target simulasi
                    MANABI, bukan angka resmi. Waktu resmi disesuaikan bila soal kurang.
                  </p>
                </div>
              )}
            </section>

            <section className="bg-card flex min-h-0 flex-col rounded-2xl border p-4" aria-labelledby="hist-title">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2 id="hist-title" className="flex items-center gap-2 font-bold">
                  <History className="size-5" aria-hidden /> Riwayat Mock Examination
                </h2>
                {history && history.length > 3 && (
                  <button type="button" onClick={() => setAllOpen(true)} className="text-primary flex items-center text-xs font-semibold">
                    Lihat Semua <ChevronRight className="size-3.5" />
                  </button>
                )}
              </div>
              <div className="min-h-0 flex-1 overflow-auto" data-testid="mock-history">
                <HistoryList items={history} error={historyError} onRetry={loadHistory} limit={3} />
              </div>
            </section>
          </div>
        </div>
      </div>

      <Dialog open={allOpen} onOpenChange={setAllOpen}>
        <DialogContent className="max-h-[80vh] overflow-auto">
          <DialogHeader>
            <DialogTitle>Semua Riwayat Mock Examination</DialogTitle>
            <DialogDescription>Skor adalah estimasi MANABI, bukan skor resmi JLPT.</DialogDescription>
          </DialogHeader>
          <HistoryList items={history} error={historyError} onRetry={loadHistory} />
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
        <button type="button" className="text-primary underline" onClick={onRetry}>
          Coba lagi
        </button>
      </p>
    );
  if (!items.length) return <p className="text-muted-foreground text-sm">Belum pernah mengerjakan Mock Examination.</p>;
  return (
    <ul className="space-y-2">
      {(limit ? items.slice(0, limit) : items).map((h) => {
        const e = h.estimated_result;
        const lvl = e?.level ?? Number(/N(\d)/.exec(h.title)?.[1] ?? 1);
        const pct = scorePct(h);
        const verdict =
          h.status === "in_progress"
            ? { t: "Berjalan", c: "bg-[#e0ebfd] text-[#2f62c9]" }
            : h.status === "abandoned"
              ? { t: "Ditinggal", c: "bg-muted text-muted-foreground" }
              : e?.verdict === "pass"
                ? { t: "合格", c: "bg-[#dcf5e4] text-[#1f8a4c]" }
                : e?.verdict === "fail"
                  ? { t: "不合格", c: "bg-[#fde2e4] text-[#c52238]" }
                  : { t: "判定不可", c: "bg-muted text-muted-foreground" };
        return (
          <li key={h.id}>
            <Link
              href={`/mock-exam/session/${h.id}`}
              className="bg-background/70 hover:bg-accent/60 flex items-center gap-3 rounded-xl border p-2.5 transition-colors"
            >
              <span className="bg-accent text-accent-foreground grid size-10 shrink-0 place-items-center rounded-lg text-sm font-bold">
                N{lvl}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {new Date(h.started_at).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })}
                </span>
                <span className="text-muted-foreground block truncate text-xs">
                  {e?.total_estimate !== undefined
                    ? `Skor est.: ${e.total_estimate} / ${e.total_max} (${pct}%)`
                    : h.status === "in_progress"
                      ? `${h.answered}/${h.total_questions} dijawab`
                      : pct !== null
                        ? `Benar ${pct}%`
                        : h.title}
                </span>
              </span>
              <span lang="ja" className={cn("rounded-full px-2.5 py-1 text-xs font-bold", verdict.c)}>
                {verdict.t}
              </span>
              <ChevronRight className="text-muted-foreground size-4 shrink-0" aria-hidden />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="mb-5">
      <h3 className="mb-2.5 flex items-center gap-2 font-semibold">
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
    <div className="bg-background/60 rounded-xl border p-3">
      <p className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold">
        {icon} {title}
      </p>
      {children}
    </div>
  );
}

function Stat({ icon, tone, label, value }: { icon: React.ReactNode; tone: string; label: string; value: string | null }) {
  return (
    <div className="bg-card flex items-center gap-3 rounded-2xl border p-3">
      <span className={cn("grid size-11 shrink-0 place-items-center rounded-xl", tone)} aria-hidden>
        {icon}
      </span>
      <div className="min-w-0">
        <p className="text-muted-foreground truncate text-xs sm:text-sm">{label}</p>
        {value === null ? <Skeleton className="mt-1 h-7 w-12" /> : <p className="text-xl font-bold tabular-nums sm:text-2xl">{value}</p>}
      </div>
    </div>
  );
}
