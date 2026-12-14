"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Bookmark, BookOpen, ExternalLink, Info, Languages, PenLine, Sparkles, Volume2, X } from "lucide-react";
import { StrokeOrder } from "@/components/cards/stroke-order";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import {
  kanjiFullSchema,
  levelLabel,
  notifyKanjiChanged,
  STATUS_LABEL,
  STATUS_ORDER,
  translateOutSchema,
  type KanjiFull,
  type KanjiStatus,
} from "@/lib/kanji-library-schemas";
import { speakJa } from "@/lib/speech";
import { cn } from "@/lib/utils";
import { localizedMap } from "@/lib/i18n/runtime";
import { tNow, useI18n } from "@/lib/i18n/auth-i18n";

const CATEGORY_LABEL: Record<string, string> = localizedMap("kanji.cat", ["jouyou", "jinmeiyou", "other"]);
const ISSUE_LABEL: Record<string, string> = localizedMap("kanji.issue", ["stroke_count_variant", "stroke_mismatch_kanjialive", "no_kanjivg", "kanjivg_incomplete", "no_example_word", "no_example_sentence", "no_frequency", "level_shift_vs_old_jlpt"]);

export function AiBadge() {
  const { t: tx } = useI18n();
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
      title={tx("kj.diterjemahkan_ai_dari_arti_inggris")}
    >
      <Sparkles className="size-3" /> {tx("kj.ai_perlu_dicek")}
    </span>
  );
}

export function StatusPill({ status, className }: { status: KanjiStatus; className?: string }) {
  const tone: Record<KanjiStatus, string> = {
    not_started: "bg-stone-100 text-stone-600 dark:bg-white/10 dark:text-stone-300",
    learning: "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200",
    mastered: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200",
    review: "bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-200",
  };
  return <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap", tone[status], className)}>{STATUS_LABEL[status]}</span>;
}

function Section({ icon, title, children, testid }: { icon: React.ReactNode; title: string; children: React.ReactNode; testid?: string }) {
  return (
    <section className="rounded-2xl border border-[#f1d6cb]/80 bg-white/70 p-3 dark:border-white/10 dark:bg-white/5" data-testid={testid}>
      <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-[#3a2a2f] dark:text-[#f6ecee]">
        <span className="text-[#bd252d] dark:text-[#ffb3b9]">{icon}</span>
        {title}
      </h3>
      {children}
    </section>
  );
}

/** Panel detail kanji (kanan di desktop, lembar di HP). Semua data dari /kanji-library/kanji/{char}. */
export function KanjiDetailPanel({ char, onClose, className }: { char: string; onClose?: () => void; className?: string }) {
  const { t: tx } = useI18n();
  const [k, setK] = useState<KanjiFull | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset saat kanji berganti
    setK(null);
    setError(null);
    api(`/kanji-library/kanji/${encodeURIComponent(char)}`, kanjiFullSchema)
      .then((d) => alive && setK(d))
      .catch((e) => alive && setError(e instanceof Error ? e.message : tNow("kj.gagal_memuat_kanji")));
    return () => {
      alive = false;
    };
  }, [char]);

  const post = useCallback(
    async (path: string, body: unknown) => {
      setBusy(true);
      try {
        const d = await api(`/kanji-library/kanji/${encodeURIComponent(char)}/${path}`, kanjiFullSchema, { method: "POST", body });
        setK(d);
        notifyKanjiChanged();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : tNow("kj.gagal_menyimpan"));
      } finally {
        setBusy(false);
      }
    },
    [char],
  );

  const translate = async () => {
    setBusy(true);
    try {
      const r = await api(`/kanji-library/translate?char=${encodeURIComponent(char)}`, translateOutSchema, { method: "POST" });
      if (r.filled === 0) toast.message(tx("kj.ai_belum_berhasil_mengisi_arti"));
      const d = await api(`/kanji-library/kanji/${encodeURIComponent(char)}`, kanjiFullSchema);
      setK(d);
      notifyKanjiChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("kj.gagal_menerjemahkan"));
    } finally {
      setBusy(false);
    }
  };

  if (error) return <div className={cn("bg-card rounded-3xl border p-5 text-sm", className)}>{error}</div>;
  if (!k)
    return (
      <div className={cn("bg-card space-y-3 rounded-3xl border p-5", className)}>
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );

  const kanjiAlive = k.sources.find((s) => s.code === "kanji_alive");
  return (
    <article className={cn("bg-card min-w-0 space-y-3 overflow-x-hidden rounded-3xl border p-4 sm:p-5", className)} data-testid="kanji-detail" data-char={k.character}>
      <header className="flex gap-4">
        <div className="grid size-24 shrink-0 place-items-center rounded-2xl border border-[#f1d6cb] bg-white text-6xl shadow-sm sm:size-28 sm:text-7xl dark:border-white/10 dark:bg-white/10">
          <span lang="ja" className="font-serif-jp" data-testid="detail-char">
            {k.character}
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="vk-red rounded-full px-2.5 py-0.5 text-xs font-semibold text-white" data-testid="detail-level">
                {k.level ? `JLPT ${levelLabel(k.level)}` : tx("kj.di_luar_daftar")}
              </span>
              {k.stroke_count && (
                <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
                  <PenLine className="size-3" /> {k.stroke_count} goresan
                </span>
              )}
              {k.category && <span className="text-muted-foreground text-xs">· {CATEGORY_LABEL[k.category] ?? k.category}</span>}
            </div>
            {onClose && (
              <button type="button" aria-label={tx("kj.tutup_detail")} onClick={onClose} className="text-muted-foreground hover:text-foreground -mt-1 rounded-full p-1">
                <X className="size-4" />
              </button>
            )}
          </div>
          <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 break-words gap-y-0.5 text-sm">
            <dt className="text-muted-foreground">{tx("kj.arti_id")}</dt>
            <dd data-testid="detail-meaning-id">
              {k.meaning_id ? (
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  {k.meaning_id} {k.meaning_id_origin === "ai_generated" && <AiBadge />}
                </span>
              ) : (
                <span className="text-muted-foreground italic">{tx("kj.belum_ada")}</span>
              )}
            </dd>
            <dt className="text-muted-foreground">{tx("kj.arti_en")}</dt>
            <dd data-testid="detail-meaning-en">{k.meanings_en.join(", ") || "-"}</dd>
            {k.radical && (
              <>
                <dt className="text-muted-foreground">{tx("kj.radikal")}</dt>
                <dd>
                  <span lang="ja" className="font-serif-jp">
                    {k.radical}
                  </span>
                  {k.radical_name ? ` (${k.radical_name})` : ""} {k.radical_number ? <span className="text-muted-foreground text-xs">#{k.radical_number}</span> : null}
                </dd>
              </>
            )}
          </dl>
        </div>
      </header>

      {!k.meaning_id && (
        <Button size="sm" variant="outline" disabled={busy} onClick={translate} data-testid="detail-translate" className="w-full">
          <Languages className="size-4" /> {tx("kj.lengkapi_arti_indonesia_dengan_ai")}
        </Button>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <label className="text-muted-foreground text-xs" htmlFor="kanji-status">
          {tx("kj.status")}
        </label>
        <select
          id="kanji-status"
          data-testid="detail-status"
          className="h-8 rounded-full border bg-white/90 px-3 text-sm dark:bg-white/10"
          value={k.status}
          disabled={busy}
          onChange={(e) => post("status", { status: e.target.value })}
        >
          {STATUS_ORDER.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        <Button
          size="sm"
          variant={k.bookmarked ? "default" : "outline"}
          className={cn(k.bookmarked && "vk-red border-transparent text-white")}
          disabled={busy}
          data-testid="detail-bookmark"
          aria-pressed={k.bookmarked}
          onClick={() => post("bookmark", { bookmarked: !k.bookmarked })}
        >
          <Bookmark className={cn("size-4", k.bookmarked && "fill-current")} /> {k.bookmarked ? tx("kj.ditandai") : tx("kj.tandai")}
        </Button>
        <Button size="sm" variant="outline" onClick={() => speakJa(k.character)} aria-label={tx("kj.dengarkan")}>
          <Volume2 className="size-4" />
        </Button>
      </div>
      {k.srs?.due_at && (
        <p className="text-muted-foreground text-xs">
          {tx("kj.review_berikutnya")} {new Date(k.srs.due_at).toLocaleDateString("id-ID", { day: "numeric", month: "short" })} {tx("kj.interval")} {k.srs.interval_days} {tx("kj.hari_benar")} {k.srs.correct_count}{tx("kj.salah")}{" "}
          {k.srs.incorrect_count}
        </p>
      )}

      <Section icon={<BookOpen className="size-4" />} title={tx("kj.bacaan")} testid="detail-readings">
        <div className="grid gap-2 text-sm sm:grid-cols-2">
          {(
            [
              [tx("kj.on_yomi"), k.on],
              [tx("kj.kun_yomi"), k.kun],
            ] as const
          ).map(([label, list]) => (
            <div key={label}>
              <p className="text-muted-foreground text-xs">{label}</p>
              {list.length ? (
                <ul className="mt-0.5 space-y-0.5">
                  {list.map((r) => (
                    <li key={r.reading}>
                      <span lang="ja" className="font-serif-jp">
                        {r.reading}
                      </span>{" "}
                      <span className="text-muted-foreground text-xs">({r.romaji})</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground">-</p>
              )}
            </div>
          ))}
        </div>
      </Section>

      <Section icon={<PenLine className="size-4" />} title={tx("kj.urutan_goresan")} testid="detail-stroke">
        <StrokeOrder char={k.character} />
        {kanjiAlive && k.stroke?.has_video && (
          <p className="text-muted-foreground mt-2 text-xs">
            {tx("kj.video_tulisan_tangan_tersedia_di")}{" "}
            <a className="underline" href="https://kanjialive.com/" target="_blank" rel="noreferrer">
              Kanji alive
            </a>{" "}
            (CC BY 4.0).
          </p>
        )}
      </Section>

      <Section icon={<BookOpen className="size-4" />} title={tx("kj.contoh_kata_length", { length: k.words.length })} testid="detail-words">
        {k.words.length ? (
          <ul className="space-y-1.5 text-sm">
            {k.words.map((w) => (
              <li key={w.ja + w.reading} className="flex flex-wrap items-baseline gap-x-2">
                <button type="button" lang="ja" className="font-serif-jp text-base hover:text-[#bd252d]" onClick={() => speakJa(w.ja)} title={tx("kj.dengarkan")}>
                  {w.ja}
                </button>
                {w.reading && w.reading !== w.ja && (
                  <span lang="ja" className="text-muted-foreground text-xs">
                    {w.reading}
                  </span>
                )}
                {w.vocab_level && <span className="rounded-full bg-[#fdeceb] px-1.5 text-[10px] text-[#a3172a] dark:bg-white/10 dark:text-[#ffb3b9]">N{w.vocab_level}</span>}
                <span className="basis-full text-[13px]">
                  {w.id ? (
                    <>
                      {w.id} {w.id_origin === "ai_generated" && <AiBadge />}
                      <span className="text-muted-foreground block text-xs">{w.en}</span>
                    </>
                  ) : (
                    w.en
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">{tx("kj.belum_ada_contoh_kata_umum")}</p>
        )}
      </Section>

      <Section icon={<BookOpen className="size-4" />} title={tx("kj.contoh_kalimat_length", { length: k.sentences.length })} testid="detail-sentences">
        {k.sentences.length ? (
          <ul className="space-y-2 text-sm">
            {k.sentences.map((s) => (
              <li key={s.ja}>
                <p lang="ja" className="font-serif-jp">
                  {s.ja}
                </p>
                {s.id && (
                  <p className="text-[13px]">
                    {s.id} {s.id_origin === "ai_generated" && <AiBadge />}
                  </p>
                )}
                <p className="text-muted-foreground text-xs">
                  {s.en}
                  {s.source_ref && <> {tx("kj.tatoeba")}{s.source_ref}</>}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground text-sm">{tx("kj.belum_ada_contoh_kalimat_tatoeba")}</p>
        )}
      </Section>

      <Section icon={<Info className="size-4" />} title={tx("kj.sumber_dan_catatan_level")} testid="detail-sources">
        <p className="text-muted-foreground text-xs">{k.level_note}</p>
        {k.level_sources.length > 0 && (
          <ul className="mt-1.5 text-xs">
            {k.level_sources.map((l) => (
              <li key={l.source + l.scheme}>
                {l.scheme === "old" ? tx("kj.jlpt_lama_sebelum_2010_level", { level: l.level }) : `${l.source === "waller" ? "Daftar Waller" : l.source}: N${l.level}`}
                {l.note ? ` · ${l.note}` : ""}
              </li>
            ))}
          </ul>
        )}
        {k.issues.length > 0 && (
          <ul className="mt-1.5 list-disc pl-4 text-xs text-amber-800 dark:text-amber-200" data-testid="detail-issues">
            {k.issues.map((i) => (
              <li key={i}>{ISSUE_LABEL[i] ?? i}</li>
            ))}
          </ul>
        )}
        <p className="text-muted-foreground mt-1.5 text-[11px]">
          {k.sources.map((s) => `${s.name}${s.version ? ` ${s.version}` : ""} (${s.license})`).join(" · ")}
        </p>
        <Link href={`/library/kanji/${encodeURIComponent(k.character)}`} className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-[#bd252d] hover:underline dark:text-[#ffb3b9]">
          {tx("kj.catatan_ai_dan_kemunculan_di")} <ExternalLink className="size-3" />
        </Link>
      </Section>
    </article>
  );
}
