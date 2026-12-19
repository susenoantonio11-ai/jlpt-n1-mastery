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
import { tNow, useI18n } from "@/lib/i18n/auth-i18n";
import { adminQuestionPath, QUESTION_BANK_HOME } from "@/lib/question-links";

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
  if (!d.audio) return tNow("media2.err.audio");
  if (!d.stem_ja.trim()) return tNow("media2.err.stem");
  const opts = d.options.map((o) => o.trim());
  if (opts.some((o) => !o)) return tNow("media2.err.empty");
  if (new Set(opts).size !== opts.length) return tNow("media2.err.dup");
  return null;
}

export function ChokaiImport() {
  const { t: tx } = useI18n();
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
      toast.error(tx("media2.upload_belum_tersedia_penyimpanan_file"));
      return;
    }
    for (const f of files) {
      if (!AUDIO_EXTS.includes(extOf(f.name))) {
        toast.error(tx("media2.name_bukan_file_audio_mp3", { name: f.name }));
        continue;
      }
      if (f.size > MEDIA_MAX_MB * 1024 * 1024) {
        toast.error(tx("media2.name_maksimal_media_max_mb", { name: f.name, MEDIA_MAX_MB }));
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
          `${f.name}: ${e instanceof Error ? e.message : tx("media2.uploadFailed")}`,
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
        change_note: tx("media2.import_choukai"),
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
        error: e instanceof Error ? e.message : tx("media2.gagal_menyimpan"),
      });
      return false;
    }
  }

  async function saveAll() {
    let ok = 0;
    for (const d of drafts.filter((x) => !x.savedId)) if (await save(d)) ok++;
    if (ok) toast.success(tx("media2.ok_soal_choukai_tersimpan_di", { ok }));
  }

  const pending = drafts.filter((d) => !d.savedId).length;
  const saved = drafts.filter((d) => d.savedId).length;

  return (
    <div>
      <PageHeader
        title={tx("media2.import_soal_choukai")}
        description={tx("media2.upload_audio_isi_pilihan_dan")}
        actions={
          <Button variant="outline" asChild>
            <Link href={folderId ? `/resources/content-studio/files?folder=${folderId}` : "/resources/content-studio/files"}>
              {tx("media2.buka_media_library")}
            </Link>
          </Button>
        }
      />
      <Alert className="border-primary/40 bg-primary/5 mb-4" data-testid="full-audio-hint">
        <Headphones />
        <AlertTitle>{tx("media2.choukaiFullTitle")}</AlertTitle>
        <AlertDescription>
          <p>{tx("media2.choukaiFullBody")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" asChild>
              <Link href={folderId ? `/resources/content-studio/files?folder=${folderId}` : "/resources/content-studio/files"}>{tx("media2.choukaiFullUpload")}</Link>
            </Button>
            <Button size="sm" variant="outline" asChild>
              <Link href="/resources/content-studio/choukai">{tx("media2.choukaiFullMaterials")}</Link>
            </Button>
          </div>
        </AlertDescription>
      </Alert>
      <Alert className="mb-4">
        <Headphones />
        <AlertTitle>{tx("media2.cara_pakai")}</AlertTitle>
        <AlertDescription>
          <ol className="list-decimal space-y-0.5 pl-5">
            <li>
              {tx("media2.buat_folder_di_media_library")}{" "}
              {folderName ? (
                <b>{tx("media2.audio_akan_masuk_ke_folder")} {folderName}.</b>
              ) : (
                tx("media2.tanpa_folder_audio_masuk_ke")
              )}
            </li>
            <li>
              {tx("media2.upload_satu_file_audio_per")}
            </li>
            <li>
              {tx("media2.pilihan_berisi_gambar_biarkan_pilihan")}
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
          {uploading ? tx("media2.mengupload_uploading", { uploading }) : tx("media2.upload_audio")}
        </Button>
        <Button
          variant="outline"
          onClick={() => setDrafts((d) => [...d, newDraft(null)])}
        >
          <Plus /> {tx("media2.kartu_soal_kosong")}
        </Button>
        {pending > 0 && (
          <Button
            variant="secondary"
            onClick={() => void saveAll()}
            data-testid="save-all-chokai"
          >
            <Save /> {tx("media2.simpan_semua")}{pending})
          </Button>
        )}
        {saved > 0 && (
          <Button variant="ghost" asChild>
            <Link href={QUESTION_BANK_HOME}>
              {tx("media2.lihat")} {saved} {tx("media2.soal_di_question_bank")} <ExternalLink />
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
            {tx("media2.belum_ada_audio_tekan_upload")}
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
                {tx("media2.soal")} {idx + 1}
                {d.audio ? `: ${d.audio.title}` : ""}
              </CardTitle>
              <div className="flex items-center gap-2">
                {d.savedId ? (
                  <Badge className="bg-emerald-600">
                    <CheckCircle2 /> {tx("media2.tersimpan")}
                  </Badge>
                ) : (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={tx("media2.buang_kartu_soal_n", { n: idx + 1 })}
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
                    <Link href={adminQuestionPath(d.savedId)}>{tx("media2.buka_soal")}</Link>
                  </Button>
                </div>
              ) : (
                <>
                  <div className="space-y-1">
                    <Label>{tx("media2.audio")}</Label>
                    <MediaPicker allowUpload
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
                      <Label htmlFor={`${d.key}-type`}>{tx("media2.jenis_soal")}</Label>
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
                      <Label htmlFor={`${d.key}-diff`}>{tx("media2.tingkat_kesulitan")}</Label>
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
                      {tx("media2.instruksi_opsional")}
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
                    <Label htmlFor={`${d.key}-stem`}>{tx("media2.pertanyaan")}</Label>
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
                      {tx("media2.pilihan_jawaban_klik_lingkaran_untuk")}
                    </legend>
                    {d.options.map((o, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          aria-label={
                            d.correct === i + 1
                              ? tx("media2.pilihan_n_jawaban_benar", { n: i + 1 })
                              : tx("media2.tandai_pilihan_n_benar", { n: i + 1 })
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
                          aria-label={tx("media2.pilihan_n", { n: i + 1 })}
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
                        ? tx("media2.kunci_nomor_correct", { correct: d.correct })
                        : tx("media2.kunci_belum_diisi_soal_tanpa")}
                    </p>
                  </fieldset>
                  <div className="space-y-1">
                    <Label>{tx("media2.gambar_soal_opsional")}</Label>
                    <MediaPicker allowUpload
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
                      {tx("media2.skrip_audio_opsional_tampil_setelah")}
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
                    {tx("media2.simpan_ke_question_bank")}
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
