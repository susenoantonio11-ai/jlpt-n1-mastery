"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  CheckCircle2,
  Circle,
  ExternalLink,
  Headphones,
  Loader2,
  Plus,
  Save,
  Trash2,
  Upload,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/api";
import {
  assetSchema,
  browseSchema,
  uploadMedia,
  type MediaAsset,
} from "@/lib/media-schemas";
import {
  QUESTION_TYPES,
  questionDetailSchema,
  type QuestionInput,
} from "@/lib/question-schemas";
import { AUDIO_EXTS, extOf, MEDIA_MAX_MB } from "@/lib/upload-types";
import { AudioPlayer } from "./audio-player";
import { MediaPicker, useUploadMode } from "./media-picker";

const LISTENING_TYPES = QUESTION_TYPES.filter(
  (t) => t.category === "listening",
);
const DEFAULT_STEM = "音声を聞いて、最もよいものを一つ選んでください。";

type Draft = {
  key: string;
  audio: { id: string; title: string } | null;
  image: { id: string; title: string; kind: "image" | "audio" } | null;
  question_type: string;
  prompt_ja: string;
  stem_ja: string;
  options: string[];
  correct: number | null;
  difficulty: number;
  transcript: string;
  transcriptOrig: string;
  saving: boolean;
  savedId?: string;
  error?: string;
};

let seq = 0;
function newDraft(
  audio: MediaAsset | null,
  image: MediaAsset | null = null,
): Draft {
  return {
    key: `d${++seq}`,
    audio: audio ? { id: audio.id, title: audio.title } : null,
    image: image ? { id: image.id, title: image.title, kind: "image" } : null,
    question_type: "listening_task",
    prompt_ja: "",
    stem_ja: DEFAULT_STEM,
    options: ["1", "2", "3", "4"],
    correct: null,
    difficulty: 3,
    transcript: audio?.transcript_ja ?? "",
    transcriptOrig: audio?.transcript_ja ?? "",
    saving: false,
  };
}

function validate(d: Draft): string | null {
  if (!d.audio) return "Pilih atau upload audio dulu";
  if (!d.stem_ja.trim()) return "Teks pertanyaan wajib diisi";
  const opts = d.options.map((o) => o.trim());
  if (opts.some((o) => !o)) return "Semua pilihan harus diisi";
  if (new Set(opts).size !== opts.length) return "Ada pilihan yang sama";
  return null;
}

export function ChokaiImport() {
  const params = useSearchParams();
  const folderId = params.get("folder");
  const upload = useUploadMode();
  const [folderName, setFolderName] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [uploading, setUploading] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!folderId) return;
    api(`/media/browse?folder_id=${folderId}`, browseSchema)
      .then((b) => setFolderName(b.path.map((p) => p.name).join(" / ")))
      .catch(() => setFolderName(null));
  }, [folderId]);

  useEffect(() => {
    const assetId = params.get("asset");
    if (!assetId) return;
    api(`/media/assets/${assetId}`, assetSchema)
      .then((a) =>
        setDrafts((d) =>
          d.length ? d : [a.kind === "audio" ? newDraft(a) : newDraft(null, a)],
        ),
      )
      .catch(() => undefined);
  }, [params]);

  const patch = (key: string, p: Partial<Draft>) =>
    setDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, ...p } : d)));

  async function onFiles(files: File[]) {
    if (!upload || upload.mode === "unavailable") {
      toast.error("Upload belum tersedia: penyimpanan file belum terhubung.");
      return;
    }
    for (const f of files) {
      if (!AUDIO_EXTS.includes(extOf(f.name))) {
        toast.error(`${f.name}: bukan file audio (mp3, m4a, wav, ogg)`);
        continue;
      }
      if (f.size > MEDIA_MAX_MB * 1024 * 1024) {
        toast.error(`${f.name}: maksimal ${MEDIA_MAX_MB} MB`);
        continue;
      }
      setUploading(`${f.name} 0%`);
      try {
        const a = await uploadMedia(f, {
          folderId,
          mode: upload.mode,
          userId: upload.userId,
          onPct: (n) => setUploading(`${f.name} ${n}%`),
        });
        setDrafts((ds) => [...ds, newDraft(a)]);
      } catch (e) {
        toast.error(
          `${f.name}: ${e instanceof Error ? e.message : "upload gagal"}`,
        );
      }
    }
    setUploading(null);
  }

  async function save(d: Draft): Promise<boolean> {
    const err = validate(d);
    if (err) {
      patch(d.key, { error: err });
      return false;
    }
    patch(d.key, { saving: true, error: undefined });
    try {
      if (d.audio && d.transcript.trim() !== d.transcriptOrig.trim()) {
        await api(`/media/assets/${d.audio.id}`, assetSchema, {
          method: "PATCH",
          body: { transcript_ja: d.transcript },
        });
      }
      const body: QuestionInput = {
        category: "listening",
        question_type: d.question_type,
        prompt_ja: d.prompt_ja.trim() || null,
        stem_ja: d.stem_ja.trim(),
        target_text: null,
        passage_ja: null,
        options: d.options.map((t) => ({ text_ja: t.trim() })),
        correct_position: d.correct,
        difficulty: d.difficulty,
        reading: null,
        translation_id: null,
        explanation: null,
        grammar_ids: [],
        tags: ["choukai"],
        change_note: "Import choukai",
        audio_asset_id: d.audio?.id ?? null,
        image_asset_id: d.image?.id ?? null,
      };
      const q = await api("/questions", questionDetailSchema, {
        method: "POST",
        body,
      });
      patch(d.key, {
        saving: false,
        savedId: q.id,
        transcriptOrig: d.transcript,
      });
      return true;
    } catch (e) {
      patch(d.key, {
        saving: false,
        error: e instanceof Error ? e.message : "Gagal menyimpan",
      });
      return false;
    }
  }

  async function saveAll() {
    let ok = 0;
    for (const d of drafts.filter((x) => !x.savedId)) if (await save(d)) ok++;
    if (ok) toast.success(`${ok} soal choukai tersimpan di Question Bank`);
  }

  const pending = drafts.filter((d) => !d.savedId).length;
  const saved = drafts.filter((d) => d.savedId).length;

  return (
    <div>
      <PageHeader
        title="Import soal choukai (聴解)"
        description="Upload audio, isi pilihan dan kunci jawaban, lalu simpan ke Question Bank. Soal choukai yang punya audio bisa dikerjakan di Practice Center."
        actions={
          <Button variant="outline" asChild>
            <Link href={folderId ? `/media?folder=${folderId}` : "/media"}>
              Buka Media Library
            </Link>
          </Button>
        }
      />
      <Alert className="mb-4">
        <Headphones />
        <AlertTitle>Cara pakai</AlertTitle>
        <AlertDescription>
          <ol className="list-decimal space-y-0.5 pl-5">
            <li>
              Buat folder di Media Library (misalnya &quot;N1 2023 Juli&quot;),
              lalu buka halaman ini dari folder itu agar audio tersimpan rapi.{" "}
              {folderName ? (
                <b>Audio akan masuk ke folder: {folderName}.</b>
              ) : (
                "Tanpa folder, audio masuk ke tingkat teratas."
              )}
            </li>
            <li>
              Upload satu file audio per soal (bisa banyak sekaligus). Satu
              kartu soal dibuat per audio.
            </li>
            <li>
              Pilihan berisi gambar? Biarkan pilihan bernomor 1 sampai 4 dan
              tempel gambar soalnya. Kunci jawaban hanya diisi bila tersedia
              dari sumber, jangan menebak.
            </li>
          </ol>
        </AlertDescription>
      </Alert>

      <div className="mb-4 flex flex-wrap gap-2">
        <Button
          onClick={() => fileRef.current?.click()}
          disabled={
            uploading !== null || !upload || upload.mode === "unavailable"
          }
        >
          {uploading ? <Loader2 className="animate-spin" /> : <Upload />}
          {uploading ? `Mengupload ${uploading}` : "Upload audio"}
        </Button>
        <Button
          variant="outline"
          onClick={() => setDrafts((d) => [...d, newDraft(null)])}
        >
          <Plus /> Kartu soal kosong
        </Button>
        {pending > 0 && (
          <Button
            variant="secondary"
            onClick={() => void saveAll()}
            data-testid="save-all-chokai"
          >
            <Save /> Simpan semua ({pending})
          </Button>
        )}
        {saved > 0 && (
          <Button variant="ghost" asChild>
            <Link href="/questions?category=listening">
              Lihat {saved} soal di Question Bank <ExternalLink />
            </Link>
          </Button>
        )}
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          data-testid="chokai-file-input"
          accept={AUDIO_EXTS.map((e) => `.${e}`).join(",")}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            void onFiles(files);
          }}
        />
      </div>

      {drafts.length === 0 && (
        <Card>
          <CardContent className="text-muted-foreground py-10 text-center text-sm">
            Belum ada audio. Tekan Upload audio untuk mulai.
          </CardContent>
        </Card>
      )}

      <div className="space-y-4">
        {drafts.map((d, idx) => (
          <Card
            key={d.key}
            data-testid="chokai-draft"
            className={d.savedId ? "border-emerald-300" : undefined}
          >
            <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
              <CardTitle className="text-base">
                Soal {idx + 1}
                {d.audio ? `: ${d.audio.title}` : ""}
              </CardTitle>
              <div className="flex items-center gap-2">
                {d.savedId ? (
                  <Badge className="bg-emerald-600">
                    <CheckCircle2 /> Tersimpan
                  </Badge>
                ) : (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Buang kartu soal ${idx + 1}`}
                    onClick={() =>
                      setDrafts((ds) => ds.filter((x) => x.key !== d.key))
                    }
                  >
                    <Trash2 />
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {d.savedId ? (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  {d.audio && (
                    <AudioPlayer assetId={d.audio.id} className="flex-1" />
                  )}
                  <Button size="sm" variant="outline" asChild>
                    <Link href={`/questions/${d.savedId}`}>Buka soal</Link>
                  </Button>
                </div>
              ) : (
                <>
                  <div className="space-y-1">
                    <Label>Audio</Label>
                    <MediaPicker
                      kind="audio"
                      folderId={folderId}
                      value={d.audio ? { ...d.audio, kind: "audio" } : null}
                      onChange={(v) =>
                        patch(d.key, {
                          audio: v ? { id: v.id, title: v.title } : null,
                        })
                      }
                    />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor={`${d.key}-type`}>Jenis soal</Label>
                      <NativeSelect
                        id={`${d.key}-type`}
                        value={d.question_type}
                        onChange={(e) => {
                          const t = e.target.value;
                          // 即時応答 di N1 memakai 3 pilihan
                          const n = t === "quick_response" ? 3 : 4;
                          const options = Array.from(
                            { length: n },
                            (_, i) => d.options[i] ?? String(i + 1),
                          );
                          patch(d.key, {
                            question_type: t,
                            options,
                            correct:
                              d.correct && d.correct <= n ? d.correct : null,
                          });
                        }}
                      >
                        {LISTENING_TYPES.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </NativeSelect>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`${d.key}-diff`}>Tingkat kesulitan</Label>
                      <NativeSelect
                        id={`${d.key}-diff`}
                        value={d.difficulty}
                        onChange={(e) =>
                          patch(d.key, { difficulty: Number(e.target.value) })
                        }
                      >
                        {[1, 2, 3, 4, 5].map((n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </NativeSelect>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${d.key}-prompt`}>
                      Instruksi (opsional)
                    </Label>
                    <Input
                      id={`${d.key}-prompt`}
                      lang="ja"
                      value={d.prompt_ja}
                      onChange={(e) =>
                        patch(d.key, { prompt_ja: e.target.value })
                      }
                      placeholder="問題1では、まず質問を聞いてください。"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${d.key}-stem`}>Pertanyaan</Label>
                    <Textarea
                      id={`${d.key}-stem`}
                      lang="ja"
                      rows={2}
                      value={d.stem_ja}
                      onChange={(e) =>
                        patch(d.key, { stem_ja: e.target.value })
                      }
                    />
                  </div>
                  <fieldset className="space-y-2">
                    <legend className="text-sm font-medium">
                      Pilihan jawaban (klik lingkaran untuk kunci)
                    </legend>
                    {d.options.map((o, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          aria-label={
                            d.correct === i + 1
                              ? `Pilihan ${i + 1} jawaban benar`
                              : `Tandai pilihan ${i + 1} benar`
                          }
                          onClick={() =>
                            patch(d.key, {
                              correct: d.correct === i + 1 ? null : i + 1,
                            })
                          }
                        >
                          {d.correct === i + 1 ? (
                            <CheckCircle2 className="text-emerald-600" />
                          ) : (
                            <Circle />
                          )}
                        </Button>
                        <Input
                          lang="ja"
                          value={o}
                          aria-label={`Pilihan ${i + 1}`}
                          onChange={(e) =>
                            patch(d.key, {
                              options: d.options.map((x, j) =>
                                j === i ? e.target.value : x,
                              ),
                            })
                          }
                        />
                      </div>
                    ))}
                    <p className="text-muted-foreground text-xs">
                      {d.correct
                        ? `Kunci: nomor ${d.correct}.`
                        : "Kunci belum diisi. Soal tanpa kunci tidak masuk latihan sampai kuncinya diisi."}
                    </p>
                  </fieldset>
                  <div className="space-y-1">
                    <Label>Gambar soal (opsional)</Label>
                    <MediaPicker
                      kind="image"
                      folderId={folderId}
                      value={d.image}
                      onChange={(v) =>
                        patch(d.key, {
                          image: v
                            ? { id: v.id, title: v.title, kind: "image" }
                            : null,
                        })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`${d.key}-tr`}>
                      Skrip audio (opsional, tampil setelah menjawab)
                    </Label>
                    <Textarea
                      id={`${d.key}-tr`}
                      lang="ja"
                      rows={3}
                      value={d.transcript}
                      onChange={(e) =>
                        patch(d.key, { transcript: e.target.value })
                      }
                      disabled={!d.audio}
                    />
                  </div>
                  {d.error && (
                    <p className="text-destructive text-sm">{d.error}</p>
                  )}
                  <Button onClick={() => void save(d)} disabled={d.saving}>
                    {d.saving ? <Loader2 className="animate-spin" /> : <Save />}{" "}
                    Simpan ke Question Bank
                  </Button>
                </>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
