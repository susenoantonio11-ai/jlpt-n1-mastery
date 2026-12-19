"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { toast } from "sonner";
import { BadgeCheck, BookmarkPlus, Loader2, NotebookText, Radio, Sparkles } from "lucide-react";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { cardBulkOutSchema } from "@/lib/card-schemas";
import {
  transcribeAudio,
  type MediaAsset,
  type TranscriptSegment,
  type TranscriptVocab,
} from "@/lib/media-schemas";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/auth-i18n";

type TranscriptData = {
  id: string;
  transcript_ja: string | null;
  transcript_segments?: TranscriptSegment[] | null;
  transcript_vocab?: TranscriptVocab[] | null;
  transcript_origin?: string | null;
};

const optionsSchema = z.object({ llm_transcribe: z.boolean().optional() }).passthrough();
let llmOption: Promise<boolean> | null = null;
/** Transkripsi LLM (Gemini) hanya tersedia bila admin memilihnya. Default: Whisper lokal di tab Transkrip. */
function llmTranscribeEnabled(): Promise<boolean> {
  llmOption ??= api("/media/transcriptions/options", optionsSchema)
    .then((o) => !!o.llm_transcribe)
    .catch(() => false);
  return llmOption;
}

function clock(s: number) {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}

/**
 * Transkrip audio choukai.
 * Mode Live: segmen yang sedang diputar disorot dan bisa diklik untuk melompat.
 * Mode Catatan: teks utuh dan daftar kosakata untuk dibaca ulang atau disimpan ke kartu.
 */
export function LiveTranscript({
  asset,
  audioRef,
  canTranscribe = true,
  hidden = false,
  onUpdated,
}: {
  asset: TranscriptData;
  audioRef: RefObject<HTMLAudioElement | null>;
  canTranscribe?: boolean;
  /** true: sembunyikan isi (mis. sebelum menjawab soal latihan) */
  hidden?: boolean;
  onUpdated?: (a: MediaAsset) => void;
}) {
  const { t: tx } = useI18n();
  const [mode, setMode] = useState<"live" | "note">("live");
  const [now, setNow] = useState(0);
  const [busy, setBusy] = useState(false);
  const [needOverwrite, setNeedOverwrite] = useState(false);
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const listRef = useRef<HTMLOListElement>(null);
  const segs = asset.transcript_segments ?? [];
  const vocab = asset.transcript_vocab ?? [];
  const isAi = asset.transcript_origin === "ai_generated";
  const isVerified = asset.transcript_origin === "verified";
  const [llm, setLlm] = useState(false);

  useEffect(() => {
    if (!canTranscribe) return;
    let alive = true;
    void llmTranscribeEnabled().then((v) => {
      if (alive) setLlm(v);
    });
    return () => {
      alive = false;
    };
  }, [canTranscribe]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    const tick = () => setNow(el.currentTime);
    el.addEventListener("timeupdate", tick);
    el.addEventListener("seeked", tick);
    return () => {
      el.removeEventListener("timeupdate", tick);
      el.removeEventListener("seeked", tick);
    };
  }, [audioRef, asset.id]);

  const activeIdx = segs.findIndex(
    (s, i) => now >= s.start && now < (segs[i + 1]?.start ?? s.end + 1),
  );

  useEffect(() => {
    if (mode !== "live" || activeIdx < 0) return;
    const li = listRef.current?.children[activeIdx] as HTMLElement | undefined;
    li?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [activeIdx, mode]);

  async function run(overwrite = false) {
    setBusy(true);
    try {
      const a = await transcribeAudio(asset.id, overwrite);
      setNeedOverwrite(false);
      toast.success(tx("media2.transkrip_selesai_cek_ulang_bagian"));
      onUpdated?.(a);
    } catch (e) {
      if (e instanceof ApiError && e.code === "transcript_exists") {
        setNeedOverwrite(true);
      } else {
        toast.error(e instanceof Error ? e.message : tx("media2.transkripsi_gagal"));
      }
    } finally {
      setBusy(false);
    }
  }

  async function saveVocab(items: TranscriptVocab[]) {
    const cards = items
      .filter((v) => v.word && !saved.has(v.word))
      .map((v) => ({
        kind: "vocabulary",
        term: v.word,
        reading: v.reading ?? "",
        meaning_id: v.meaning_id || "-",
        note: v.note_id ?? null,
        from_ai: isAi,
      }));
    if (!cards.length) return;
    try {
      const out = await api("/cards/bulk", cardBulkOutSchema, {
        method: "POST",
        body: { cards },
      });
      setSaved((s) => new Set([...s, ...cards.map((c) => c.term)]));
      toast.success(
        tx("media2.created_kartu_baru_updated_diperbarui", { created: out.created, updated: out.updated }),
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("media2.gagal_menyimpan_kartu"));
    }
  }

  const seek = (t: number) => {
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = t;
    void el.play().catch(() => undefined);
  };

  const hasText = segs.length > 0 || !!asset.transcript_ja;

  return (
    <div className="space-y-2 rounded-md border p-3" data-testid="live-transcript">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-medium">{tx("media2.transkrip")}</p>
        {hasText &&
          (isAi ? (
            <Badge variant="outline" className="border-amber-400 text-amber-700">
              {tx("media2.dibuat_ai_perlu_dicek")}
            </Badge>
          ) : isVerified ? (
            <Badge variant="outline" className="border-emerald-500 text-emerald-700">
              <BadgeCheck /> {tx("media2.terverifikasi")}
            </Badge>
          ) : (
            <Badge variant="secondary">{tx("media2.ditulis_user")}</Badge>
          ))}
        <div className="ml-auto flex flex-wrap gap-1">
          {hasText && !hidden && (
            <>
              <Button
                size="sm"
                variant={mode === "live" ? "secondary" : "ghost"}
                onClick={() => setMode("live")}
                disabled={segs.length === 0}
                title={segs.length === 0 ? tx("media2.skrip_tanpa_timestamp") : undefined}
              >
                <Radio /> {tx("media2.live")}
              </Button>
              <Button
                size="sm"
                variant={mode === "note" ? "secondary" : "ghost"}
                onClick={() => setMode("note")}
              >
                <NotebookText /> {tx("media2.catatan")}
              </Button>
            </>
          )}
          {canTranscribe && llm && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void run(needOverwrite)}
            >
              {busy ? <Loader2 className="animate-spin" /> : <Sparkles />}
              {needOverwrite
                ? tx("media2.timpa_skrip_saya_dengan_ai")
                : hasText
                  ? tx("media2.transkripsi_ulang_ai")
                  : tx("media2.transkripsi_ai")}
            </Button>
          )}
        </div>
      </div>
      {busy && (
        <p className="text-muted-foreground text-xs">
          {tx("media2.mengirim_audio_ke_ai_audio")}
        </p>
      )}
      {needOverwrite && (
        <p className="text-xs text-amber-700">
          {tx("media2.audio_ini_sudah_punya_skrip")}
        </p>
      )}
      {!hasText && !busy && (
        <p className="text-muted-foreground text-xs">
          {llm ? tx("media2.belum_ada_transkrip_transkripsi_ai") : tx("media2.belum_ada_transkrip_whisper")}
        </p>
      )}
      {hidden && hasText && (
        <p className="text-muted-foreground text-xs">
          {tx("media2.transkrip_disembunyikan_sampai_kamu_menj")}
        </p>
      )}

      {!hidden && hasText && mode === "live" && segs.length > 0 && (
        <ol
          ref={listRef}
          className="max-h-72 space-y-1 overflow-y-auto pr-1"
          lang="ja"
          data-testid="transcript-segments"
        >
          {segs.map((s, i) => (
            <li key={`${s.start}-${i}`}>
              <button
                type="button"
                onClick={() => seek(s.start)}
                className={cn(
                  "hover:bg-muted flex w-full gap-2 rounded px-2 py-1 text-left text-sm transition-colors",
                  i === activeIdx && "bg-primary/10 ring-primary/40 ring-1",
                )}
                aria-current={i === activeIdx ? "true" : undefined}
              >
                <span className="text-muted-foreground w-10 shrink-0 font-mono text-xs leading-5">
                  {clock(s.start)}
                </span>
                <span>
                  {s.speaker && (
                    <span className="text-muted-foreground mr-1">
                      {s.speaker}：
                    </span>
                  )}
                  {s.text_ja}
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}

      {!hidden && hasText && (mode === "note" || segs.length === 0) && (
        <p className="text-sm leading-7 whitespace-pre-wrap" lang="ja">
          {asset.transcript_ja}
        </p>
      )}

      {!hidden && vocab.length > 0 && (
        <details open={mode === "note"} className="pt-1">
          <summary className="cursor-pointer text-sm font-medium">
            {tx("media2.kosakata_dari_audio")}{vocab.length})
          </summary>
          <div className="mt-2 space-y-1">
            <Button size="sm" variant="outline" onClick={() => void saveVocab(vocab)}>
              <BookmarkPlus /> {tx("media2.simpan_semua_ke_kartu")}
            </Button>
            <ul className="divide-y text-sm">
              {vocab.map((v) => (
                <li key={v.word} className="flex items-center gap-2 py-1">
                  <span lang="ja" className="font-medium">
                    {v.word}
                  </span>
                  {v.reading && (
                    <span lang="ja" className="text-muted-foreground text-xs">
                      {v.reading}
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate">{v.meaning_id}</span>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={tx("media2.simpan_word_ke_kartu", { word: v.word })}
                    disabled={saved.has(v.word)}
                    onClick={() => void saveVocab([v])}
                  >
                    <BookmarkPlus />
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        </details>
      )}
    </div>
  );
}
