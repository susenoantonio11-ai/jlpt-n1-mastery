"use client";

import Link from "next/link";
import { localizeAttribution } from "@/lib/i18n/server-text";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { ArrowLeft, Bookmark, BookmarkCheck, Loader2, PenLine, Sparkles, Star, Volume2 } from "lucide-react";
import { StrokeOrder } from "@/components/cards/stroke-order";
import { FuriganaText } from "@/components/questions/japanese-text";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { cardSchema } from "@/lib/card-schemas";
import { COLLECT_SAVED_EVENT, SOURCE_LABEL, STATUS_LABEL, quickSaveOutSchema } from "@/lib/collect-schemas";
import { kanjiDetailSchema, type KanjiDetail } from "@/lib/library-schemas";
import { speakJa } from "@/lib/speech";
import { cn } from "@/lib/utils";
import { detailSchema, type VocabDetail } from "@/lib/vocab-schemas";
import type { z } from "zod";
import { tNow, useI18n } from "@/lib/i18n/auth-i18n";
import { localizedMap } from "@/lib/i18n/runtime";
import { learnerQuestionPath } from "@/lib/question-links";

const STATUSES = ["new", "learning", "familiar", "mastered"] as const;
type Status = (typeof STATUSES)[number];
const KANJI = /[一-鿿㐀-䶿々]/;
const toHira = (s: string) => s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const kun = (r: string) => {
  const i = r.indexOf(".");
  return i < 0 ? r : `${r.slice(0, i)}(${r.slice(i + 1)})`;
};

/* ---------- potongan bersama ---------- */

function Back() {
  const { t: tx } = useI18n();
  return (
    <Link
      href="/cards"
      className="vk-hero-shadow inline-flex items-center gap-1.5 text-sm font-semibold text-[#a3172a] hover:underline dark:text-[#ffb3b9]"
    >
      <ArrowLeft className="size-4" /> {tx("cards2.kosakata_kanji")}
    </Link>
  );
}

function Section({ title, children, testid, aside }: { title: ReactNode; children: ReactNode; testid?: string; aside?: ReactNode }) {
  return (
    <section className="bg-card rounded-3xl border p-4 sm:p-5" data-testid={testid}>
      <div className="mb-3 flex items-center gap-3">
        <h2 className="flex-1 text-base font-bold text-[#a3172a] sm:text-lg dark:text-[#ffb3b9]">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Row({ label, children, ja }: { label: string; children: ReactNode; ja?: boolean }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] gap-3 border-b border-dashed py-2 text-sm last:border-0">
      <dt className="text-muted-foreground" lang={ja ? "ja" : undefined}>
        {label}
      </dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

function LevelTag({ level, title }: { level: number | null | undefined; title: string }) {
  if (!level) return null;
  return (
    <span className="rounded-lg bg-[#f9dcd7] px-2.5 py-1 text-xs font-bold text-[#bd252d] dark:bg-[#bd252d]/25 dark:text-[#ffb3b9]" title={title}>
      N{level}
    </span>
  );
}

function AiBadge() {
  const { t: tx } = useI18n();
  return (
    <span className="rounded border border-amber-400 px-1.5 text-[10px] font-medium text-amber-700 dark:text-amber-300" title={tx("cards2.dibuat_ai_perlu_dicek")}>
      {tx("cards2.ai_perlu_dicek")}
    </span>
  );
}

/** Bookmark + status hafalan. Bila belum di koleksi: tombol simpan (保存済み / 言葉あり). */
function CollectionControls({
  inCollection,
  bookmarked,
  status,
  onPatch,
  onSave,
}: {
  inCollection: boolean;
  bookmarked: boolean;
  status: Status;
  onPatch: (b: { bookmarked?: boolean; status?: Status }) => Promise<void>;
  onSave: () => Promise<void>;
}) {
  const { t: tx } = useI18n();
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    try {
      await f();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("cards2.gagal_menyimpan"));
    } finally {
      setBusy(false);
    }
  };
  if (!inCollection)
    return (
      <Button onClick={() => void run(onSave)} disabled={busy} data-testid="vk-save">
        {busy ? <Loader2 className="animate-spin" /> : <Star />} {tx("cards2.simpan_ke_koleksi")}
      </Button>
    );
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="outline"
        className="bg-card"
        aria-pressed={bookmarked}
        disabled={busy}
        onClick={() => void run(() => onPatch({ bookmarked: !bookmarked }))}
        data-testid="vk-bookmark"
      >
        {bookmarked ? <BookmarkCheck className="fill-[#bd252d] text-[#bd252d]" /> : <Bookmark />}
        {bookmarked ? tx("cards2.di_bookmark") : tx("cards2.bookmark")}
      </Button>
      <label className="flex items-center gap-2 text-sm">
        <span className="text-muted-foreground">{tx("cards2.status")}</span>
        <select
          aria-label={tx("cards2.status_hafalan")}
          value={status}
          disabled={busy}
          onChange={(e) => void run(() => onPatch({ status: e.target.value as Status }))}
          className="bg-card h-9 rounded-md border px-2"
          data-testid="vk-status"
        >
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function useDetail<T>(path: string | null, schema: z.ZodType<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!path) return;
    try {
      setData(await api(path, schema));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : tNow("cards2.loadFail"));
    }
  }, [path, schema]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- memuat detail
    void load();
    const on = () => void load();
    window.addEventListener(COLLECT_SAVED_EVENT, on);
    return () => window.removeEventListener(COLLECT_SAVED_EVENT, on);
  }, [load]);
  return { data, setData, error, reload: load };
}

async function quickSave(text: string, kind: "kanji" | "vocabulary") {
  const out = await api("/collect/quick", quickSaveOutSchema, {
    method: "POST",
    body: { text, kind, context: { selected_text: text, source_module: "library", source_label: "Kosakata & Kanji" } },
  });
  if (out.status === "saved") toast.success(out.notice, { description: tNow("cards2.savedToCollection", { term: out.card.term }) });
  else toast.info(out.notice, { description: tNow("cards2.alreadyInCollection", { term: out.card.term }) });
  window.dispatchEvent(new CustomEvent(COLLECT_SAVED_EVENT, { detail: { card: out.card } }));
}

/* ---------- Detail kanji ---------- */

export function KanjiDetailPage() {
  const { t: tx } = useI18n();
  const ch = decodeURIComponent(String(useParams<{ char: string }>().char ?? ""));
  const { data: k, setData, error } = useDetail<KanjiDetail>(`/library/kanji/${encodeURIComponent(ch)}`, kanjiDetailSchema);
  const [explaining, setExplaining] = useState(false);

  if (error)
    return (
      <div className="space-y-4 pt-6">
        <Back />
        <p className="bg-card text-destructive rounded-2xl border p-4 text-sm">{error}</p>
      </div>
    );
  if (!k) return <Skeleton className="mt-16 h-96 rounded-3xl" />;

  const card = k.collection?.card ?? null;
  const note = k.note;
  const meaningId = card?.meaning_id || k.meaning_id || note?.meaning_id || "";
  const meaningIdIsAi = !card?.meaning_id && !k.meaning_id && !!note?.meaning_id;
  const kunPlain = k.kunyomi_plain.length ? k.kunyomi_plain : k.kunyomi;
  const hira = [...new Set([...k.onyomi.map(toHira), ...kunPlain])];
  const contexts = (k.collection?.contexts ?? []).filter((c) => c.sentence);

  async function explain() {
    setExplaining(true);
    try {
      setData(await api(`/library/kanji/${encodeURIComponent(ch)}/explain`, kanjiDetailSchema, { method: "POST" }));
      toast.success(tx("cards2.penjelasan_ai_dibuat_cek_ulang"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("cards2.gagal_membuat_penjelasan"));
    } finally {
      setExplaining(false);
    }
  }

  async function patch(b: { bookmarked?: boolean; status?: Status }) {
    if (!card) return;
    const c = await api(`/cards/${card.id}`, cardSchema, { method: "PATCH", body: b });
    setData({ ...k!, collection: k!.collection ? { ...k!.collection, card: c } : null });
    toast.success(b.status ? tx("cards2.statusToast", { s: STATUS_LABEL[b.status] ?? b.status }) : c.bookmarked ? tx("cards2.di_bookmark") : tx("cards2.bookmark_dihapus"));
  }

  return (
    <div className="space-y-5 pt-20 sm:pt-28 lg:pt-[clamp(6rem,10vw,9rem)]" data-testid="vk-kanji-detail">
      <Back />
      <section className="bg-card grid gap-5 rounded-3xl border p-5 sm:p-6 lg:grid-cols-[auto_1fr_auto]">
        <div className="flex flex-col items-center gap-3">
          <span lang="ja" className="font-serif-jp text-[7.5rem] leading-none sm:text-[9rem]">
            {k.character}
          </span>
          <div className="flex items-center gap-2">
            {k.strokes ? (
              <span lang="ja" className="rounded-lg bg-[#fce9e4] px-3 py-1 text-sm font-semibold dark:bg-white/10" data-testid="vk-strokes">
                {k.strokes}画
              </span>
            ) : null}
            <LevelTag level={k.jlpt} title={tx("cards2.level_perkiraan_jlpt_tidak_merilis")} />
          </div>
        </div>
        <dl className="min-w-0">
          <Row label={tx("cards2.onyomi")} ja>
            <span lang="ja">{k.onyomi.join("、") || "-"}</span>
          </Row>
          <Row label={tx("cards2.kunyomi")} ja>
            <span lang="ja">{k.kunyomi.map(kun).join("、") || "-"}</span>
          </Row>
          <Row label="ひらがな" ja>
            <span lang="ja">{hira.join("、") || "-"}</span>
          </Row>
          <Row label={tx("cards2.arti_id")}>
            {meaningId ? (
              <span className="inline-flex flex-wrap items-center gap-2">
                {meaningId} {meaningIdIsAi && <AiBadge />}
              </span>
            ) : (
              <span className="text-muted-foreground">{tx("cards2.belum_ada_arti_indonesia")}</span>
            )}
          </Row>
          <Row label={tx("cards2.meaning_en")}>{k.meanings_en.join(", ") || k.meaning_en || "-"}</Row>
          <Row label={tx("cards2.radikal")}>
            {k.radical ? (
              <span>
                <span lang="ja" className="font-serif-jp mr-1.5 text-lg">
                  {k.radical.character ?? ""}
                </span>
                {k.radical.name_en ?? ""} (no. {k.radical.number})
              </span>
            ) : (
              "-"
            )}
          </Row>
          {k.grade ? <Row label={tx("cards2.kelas_jepang")}>{k.grade <= 6 ? tx("cards2.sd_kelas_grade", { grade: k.grade }) : tx("cards2.j_y_smp_sma")}</Row> : null}
        </dl>
        <div className="flex flex-col gap-3 lg:w-56">
          <CollectionControls
            inCollection={!!card}
            bookmarked={card?.bookmarked ?? false}
            status={(card?.status as Status) ?? "new"}
            onPatch={patch}
            onSave={() => quickSave(k.character, "kanji")}
          />
        </div>
      </section>

      <Section
        title={
          <span className="inline-flex items-center gap-2">
            <PenLine className="size-4" /> {tx("cards2.urutan_coretan")} <span lang="ja">筆順</span>
          </span>
        }
        testid="vk-stroke-section"
      >
        <StrokeOrder char={k.character} />
      </Section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title={tx("cards2.contoh_kosakata")} testid="vk-kanji-words">
          {k.common_words.length === 0 && k.vocabulary.length === 0 ? (
            <p className="text-muted-foreground text-sm">{tx("cards2.belum_ada_contoh_kosakata_di")}</p>
          ) : (
            <ul className="divide-y">
              {k.common_words.map((w) => (
                <li key={w.word} className="flex items-baseline gap-3 py-2 text-sm">
                  <ruby lang="ja" className="font-jp text-lg font-semibold">
                    {w.word}
                    <rt>{w.reading}</rt>
                  </ruby>
                  <span className="text-muted-foreground min-w-0 flex-1">{w.meaning_en}</span>
                </li>
              ))}
              {k.vocabulary
                .filter((v) => !k.common_words.some((w) => w.word === v.word))
                .map((v) => (
                  <li key={v.word} className="flex items-baseline gap-3 py-2 text-sm">
                    <ruby lang="ja" className="font-jp text-lg font-semibold">
                      {v.word}
                      <rt>{v.reading}</rt>
                    </ruby>
                    <span className="min-w-0 flex-1">{v.meaning_id || "-"}</span>
                    <span className="text-muted-foreground text-[11px]">{tx("cards2.dari_soalmu")}</span>
                  </li>
                ))}
            </ul>
          )}
        </Section>

        <Section
          title={tx("cards2.contoh_kalimat")}
          testid="vk-kanji-sentences"
          aside={
            <Button size="sm" variant="outline" className="bg-card" disabled={explaining} onClick={() => void explain()}>
              {explaining ? <Loader2 className="animate-spin" /> : <Sparkles />} {note ? tx("cards2.buat_ulang_ai") : tx("cards2.buat_dengan_ai")}
            </Button>
          }
        >
          {!note?.examples.length && contexts.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {tx("cards2.belum_ada_contoh_kalimat_tekan")}
            </p>
          ) : (
            <ul className="space-y-3">
              {contexts.map((c) => (
                <li key={c.id} className="rounded-2xl border bg-white/70 p-3 dark:bg-white/5">
                  <p lang="ja" className="font-jp text-base">
                    {c.sentence}
                  </p>
                  {c.sentence_reading && (
                    <p lang="ja" className="text-muted-foreground text-xs">
                      {c.sentence_reading}
                    </p>
                  )}
                  {c.translation_id && <p className="mt-1 text-sm">{c.translation_id}</p>}
                  <p className="text-muted-foreground mt-1 text-[11px]">{tx("cards2.dari")} {SOURCE_LABEL[c.source_module] ?? c.source_module}</p>
                </li>
              ))}
              {note?.examples.map((ex, i) => (
                <li key={i} className="rounded-2xl border bg-white/70 p-3 dark:bg-white/5">
                  {ex.tokens.length ? (
                    <FuriganaText tokens={ex.tokens} className="text-base leading-loose" />
                  ) : (
                    <p lang="ja">{ex.ja}</p>
                  )}
                  {ex.id && <p className="text-sm">{ex.id}</p>}
                  <p className="mt-1">
                    <AiBadge />
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
      <p className="vk-hero-shadow text-muted-foreground text-[11px]">{localizeAttribution(k.attribution)}</p>
    </div>
  );
}

/* ---------- Detail kosakata ---------- */

const EX_SOURCE: Record<string, string> = {
  tatoeba: "Tatoeba (CC BY 2.0 FR)",
  ...localizedMap("cards2.exSource", ["ai", "user", "question"]),
};

export function WordDetailPage() {
  const { t: tx } = useI18n();
  const id = String(useParams<{ id: string }>().id ?? "");
  const { data: w, setData, error } = useDetail<VocabDetail>(`/vocab/my/${encodeURIComponent(id)}`, detailSchema);

  if (error)
    return (
      <div className="space-y-4 pt-6">
        <Back />
        <p className="bg-card text-destructive rounded-2xl border p-4 text-sm">{error}</p>
      </div>
    );
  if (!w) return <Skeleton className="mt-16 h-96 rounded-3xl" />;

  async function patch(b: { bookmarked?: boolean; status?: Status }) {
    const out = await api(`/vocab/my/${encodeURIComponent(id)}`, detailSchema, { method: "PATCH", body: b });
    setData(out);
    toast.success(b.status ? tx("cards2.statusToast", { s: STATUS_LABEL[b.status] ?? b.status }) : out.bookmarked ? tx("cards2.di_bookmark") : tx("cards2.bookmark_dihapus"));
  }

  const kanji = [...new Set([...w.term].filter((c) => KANJI.test(c)))];
  return (
    <div className="space-y-5 pt-20 sm:pt-28 lg:pt-[clamp(6rem,10vw,9rem)]" data-testid="vk-word-detail">
      <Back />
      <section className="bg-card grid gap-5 rounded-3xl border p-5 sm:p-6 lg:grid-cols-[auto_1fr_auto]">
        <div className="flex flex-col items-center gap-3 lg:min-w-48">
          <ruby lang="ja" className="font-jp text-5xl font-semibold sm:text-6xl">
            {w.term}
            {w.reading !== w.term && <rt className="text-base font-normal">{w.reading}</rt>}
          </ruby>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => speakJa(w.reading || w.term)}
              aria-label={tx("cards2.dengarkan_term", { term: w.term })}
              title={tx("cards2.dengarkan_suara_sintetis_browser_bukan")}
              className="grid size-10 place-items-center rounded-full border bg-white shadow-sm hover:text-[#bd252d] dark:bg-white/10"
            >
              <Volume2 className="size-5" />
            </button>
            <LevelTag
              level={w.jlpt_level}
              title={w.level_source === "user" ? tx("cards2.level_yang_kamu_tetapkan") : tx("cards2.level_perkiraan_daftar_waller_bukan")}
            />
          </div>
        </div>
        <dl className="min-w-0">
          <Row label="ひらがな" ja>
            <span lang="ja">{w.reading || "-"}</span>
          </Row>
          <Row label={tx("cards2.romaji")}>{w.romaji || "-"}</Row>
          <Row label={tx("cards2.arti_id")}>
            {w.meaning_id ? (
              <span className="inline-flex flex-wrap items-center gap-2">
                {w.meaning_id} {w.meaning_id_origin === "ai_generated" && <AiBadge />}
              </span>
            ) : (
              <span className="text-muted-foreground">{tx("cards2.belum_ada_arti_indonesia")}</span>
            )}
          </Row>
          <Row label={tx("cards2.meaning_en")}>{w.meanings_en.join("; ") || "-"}</Row>
          <Row label={tx("cards2.kategori")}>{w.category_label || w.pos.join(", ") || "-"}</Row>
          {w.set_number ? <Row label={tx("cards2.kelompok")}>{tx("cards2.kosakata")} {w.set_number}</Row> : null}
          {w.srs?.due_at && (
            <Row label={tx("cards2.review_berikutnya")}>
              {new Date(w.srs.due_at).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })} {tx("cards2.interval")}{" "}
              {w.srs.interval_days} {tx("cards2.hari")}
            </Row>
          )}
        </dl>
        <div className="flex flex-col gap-3 lg:w-56">
          <CollectionControls
            inCollection={w.in_collection}
            bookmarked={w.bookmarked}
            status={(w.status as Status) ?? "new"}
            onPatch={patch}
            onSave={() => quickSave(w.term, "vocabulary")}
          />
          {kanji.length > 0 && (
            <div className="rounded-2xl border bg-white/70 p-3 dark:bg-white/5">
              <p className="text-muted-foreground mb-2 text-xs">{tx("cards2.kanji_di_kata_ini")}</p>
              <div className="flex flex-wrap gap-2">
                {kanji.map((c) => (
                  <Link
                    key={c}
                    href={`/cards/kanji/${encodeURIComponent(c)}`}
                    lang="ja"
                    className="font-serif-jp grid size-11 place-items-center rounded-xl border bg-white text-2xl hover:border-[#bd252d] hover:text-[#bd252d] dark:bg-white/10"
                  >
                    {c}
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Section title={tx("cards2.contoh_kalimat")} testid="vk-word-examples">
          {w.examples.length === 0 ? (
            <p className="text-muted-foreground text-sm">{tx("cards2.belum_ada_contoh_kalimat_untuk")}</p>
          ) : (
            <ul className="space-y-3">
              {w.examples.map((ex, i) => (
                <li key={i} className="rounded-2xl border bg-white/70 p-3 dark:bg-white/5">
                  {ex.tokens.length ? (
                    <FuriganaText tokens={ex.tokens} target={w.term} className="font-jp text-base leading-loose" />
                  ) : (
                    <p lang="ja" className="font-jp text-base">
                      {ex.ja}
                    </p>
                  )}
                  {ex.id && (
                    <p className="text-sm">
                      {ex.id} {ex.id_origin === "ai_generated" && <AiBadge />}
                    </p>
                  )}
                  {ex.en && <p className="text-muted-foreground text-sm">{ex.en}</p>}
                  <p className="text-muted-foreground mt-1 text-[11px]">
                    {tx("cards2.sumber")} {EX_SOURCE[ex.source] ?? ex.source}
                    {ex.tokens.length ? tx("cards2.furigana_otomatis_bisa_keliru") : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title={tx("cards2.soal_terkait")}>
          {w.questions.length === 0 ? (
            <p className="text-muted-foreground text-sm">{tx("cards2.kata_ini_belum_ditemukan_di")}</p>
          ) : (
            <ul className="space-y-2">
              {w.questions.map((q) => (
                <li key={q.id}>
                  <Link href={learnerQuestionPath(q.id)} className="block rounded-xl border bg-white/70 p-2.5 text-sm hover:border-[#bd252d] dark:bg-white/5">
                    <span className="text-muted-foreground mr-2 font-mono text-xs">{q.code}</span>
                    <span lang="ja">{q.sentence || q.snippet}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {w.note && <p className="mt-3 text-sm italic">{tx("cards2.catatan")} {w.note}</p>}
        </Section>
      </div>
      <p className={cn("vk-hero-shadow text-muted-foreground text-[11px]")}>{localizeAttribution(w.attribution)}</p>
    </div>
  );
}
