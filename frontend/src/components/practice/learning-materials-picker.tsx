"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { BookOpen, Check, ChevronRight, CircleAlert, Loader2, Play, Plus, RotateCcw } from "lucide-react";
import { VkOrnaments } from "@/components/cards/vk-dashboard";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, api } from "@/lib/api";
import { INTL_LOCALE, useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";
import { catalogSessionSchema, learningCatalogSchema, type LearningCatalog } from "@/lib/question-bank-schemas";
import { cn } from "@/lib/utils";

const k = (s: string) => s as I18nKey;
const CATS = [
  { id: "kanji", ja: "漢字" },
  { id: "vocabulary", ja: "語彙" },
  { id: "grammar", ja: "文法" },
  { id: "reading", ja: "読解" },
  { id: "listening", ja: "聴解" },
] as const;
type Cat = (typeof CATS)[number]["id"];

/**
 * Learning Center > Learning Materials: pilih level JLPT dan SATU ATAU BEBERAPA kategori secara bebas.
 * Hanya materi yang ditransfer dari Question Bank yang dihitung. Kategori yang tidak dipilih tidak pernah tampil.
 * Start Learning membuat/melanjutkan sesi mode Learning di mesin sesi Practice yang sama.
 */
export function LearningMaterialsPicker() {
  const { t, locale } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const lv = Number(sp.get("level"));
  const level = [1, 2, 3, 4, 5].includes(lv) ? lv : 1;
  const selected = useMemo(() => {
    const raw = (sp.get("cats") ?? "").split(",").filter(Boolean);
    return CATS.map((c) => c.id).filter((c) => raw.includes(c)) as Cat[];
  }, [sp]);
  const [data, setData] = useState<LearningCatalog | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState<false | "start" | "restart">(false);
  const nf = useMemo(() => new Intl.NumberFormat(INTL_LOCALE[locale]), [locale]);

  useEffect(() => {
    let alive = true;
    api(`/learning-materials/catalog?level=${level}`, learningCatalogSchema)
      .then((x) => {
        if (!alive) return;
        setData(x);
        setError(false);
      })
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [level]);

  const update = (patch: { level?: number; cats?: Cat[] }) => {
    const next = new URLSearchParams(sp.toString());
    if (patch.level) next.set("level", String(patch.level));
    if (patch.cats) {
      if (patch.cats.length) next.set("cats", patch.cats.join(","));
      else next.delete("cats");
    }
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  const toggle = (c: Cat) => update({ cats: selected.includes(c) ? selected.filter((x) => x !== c) : [...selected, c] });
  const lkOn = selected.includes("kanji") && selected.includes("vocabulary");
  const toggleLK = () =>
    update({ cats: lkOn ? selected.filter((x) => x !== "kanji" && x !== "vocabulary") : [...new Set([...selected, "kanji", "vocabulary"] as Cat[])] });

  const available = selected.reduce((a, c) => a + (data?.categories[c] ?? 0), 0);
  // Hanya materi yang punya soal pada kategori terpilih, dan hanya jumlah kategori terpilih yang ditampilkan
  const materials = (data?.materials ?? [])
    .map((m) => ({ ...m, shown: selected.filter((c) => (m.category_counts[c] ?? 0) > 0) }))
    .filter((m) => m.shown.length > 0);
  const canStart = selected.length > 0 && available > 0 && !busy;

  async function start(restart = false) {
    setBusy(restart ? "restart" : "start");
    try {
      const s = await api("/learning-materials/session", catalogSessionSchema, { method: "POST", body: { level, categories: selected, restart } });
      if (s.resumed) toast(t("lmx.resumed"));
      router.push(`/practice/session/${s.session_id}`);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : t("lmx.error"));
      setBusy(false);
    }
  }

  return (
    <div className="manabi-glass manabi-studio relative" data-testid="learning-materials-picker">
      <SceneBackdrop theme="fuji-koi" />
      <VkOrnaments />
      <header className="cs-hero pb-4!">
        <nav aria-label="Breadcrumb" className="cs-eyebrow mb-2 flex items-center gap-1.5">
          <Link href="/practice" className="hover:underline">
            {t("nav.item.learning")}
          </Link>
          <ChevronRight className="size-3" aria-hidden />
          <span aria-current="page">{t("lmx.title")}</span>
        </nav>
        <h1 className="cs-title cs-hero-title flex items-center gap-3">
          <BookOpen className="size-9 text-[var(--cs-accent)]" aria-hidden /> {t("lmx.title")}
        </h1>
        <p className="cs-sub cs-hero-sub max-w-3xl">{t("lmx.sub")}</p>
      </header>

      <div className="mb-4 grid gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
        <fieldset className="cs-card p-4">
          <legend className="sr-only">{t("lmx.level")}</legend>
          <p className="cs-label mb-3" aria-hidden>
            {t("lmx.level")}
          </p>
          <div className="grid grid-cols-5 gap-2 md:grid-cols-1">
            {[1, 2, 3, 4, 5].map((l) => {
              const info = data?.levels.find((x) => x.level === l);
              return (
                <button
                  key={l}
                  type="button"
                  aria-pressed={level === l}
                  onClick={() => update({ level: l })}
                  className={cn("cs-level w-full", level === l && "cs-level-on")}
                  data-testid={`lm-level-N${l}`}
                >
                  N{l}
                  {info && info.questions > 0 && <span className="hidden text-[0.68rem] font-medium opacity-80 md:inline">· {nf.format(info.questions)}</span>}
                </button>
              );
            })}
          </div>
        </fieldset>

        <section className="cs-card p-4 sm:p-5">
          <fieldset>
            <legend className="cs-label mb-3">{t("lmx.categories")}</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="rounded-xl border border-[var(--cs-border)] p-2 sm:col-span-2">
                <button type="button" onClick={toggleLK} aria-pressed={lkOn} className="mb-1.5 flex items-center gap-2 px-1 text-sm font-semibold text-[var(--cs-title)]" aria-label={t("lmx.selectAllGroup")}>
                  <span className={cn("grid size-4 place-items-center rounded border", lkOn ? "border-[#a94b3f] bg-[#a94b3f] text-white" : "border-[var(--cs-border)]")}>{lkOn && <Check className="size-3" aria-hidden />}</span>
                  <span lang="ja">言語知識（漢字、語彙）</span>
                  <span className="text-xs font-normal text-[var(--cs-muted)]">{t("lmx.langKnowledge")}</span>
                </button>
                <div className="grid gap-2 sm:grid-cols-2">
                  {CATS.slice(0, 2).map((c) => (
                    <CatToggle key={c.id} id={c.id} ja={c.ja} on={selected.includes(c.id)} count={data?.categories[c.id]} onToggle={() => toggle(c.id)} nf={nf} />
                  ))}
                </div>
              </div>
              {CATS.slice(2).map((c) => (
                <CatToggle key={c.id} id={c.id} ja={c.ja} on={selected.includes(c.id)} count={data?.categories[c.id]} onToggle={() => toggle(c.id)} nf={nf} />
              ))}
            </div>
          </fieldset>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button type="button" className="cs-primary h-12! px-8! text-base!" disabled={!canStart} onClick={() => void start(false)} data-testid="lm-start">
              {busy === "start" ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <Play className="size-5" aria-hidden />}
              {busy === "start" ? t("lmx.starting") : t("lmx.start")}
            </button>
            {canStart && (
              <button type="button" className="cs-ghost" onClick={() => void start(true)} disabled={!!busy}>
                <RotateCcw className="size-4" aria-hidden /> {t("lmx.restart")}
              </button>
            )}
            <p className="text-sm text-[var(--cs-muted)]" role="status" aria-live="polite">
              {!data ? null : selected.length === 0 ? t("lmx.pickCategory") : available === 0 ? t("lmx.none") : t("lmx.available", { n: nf.format(available) })}
            </p>
          </div>
        </section>
      </div>

      <section className="cs-card p-4 sm:p-5" aria-labelledby="lm-list">
        <h2 id="lm-list" className="cs-h2 mb-3">
          {t("lmx.listTitle", { level })}
        </h2>
        {error ? (
          <p className="cs-empty" role="alert">
            <CircleAlert className="mx-auto mb-2 size-5 text-amber-600" aria-hidden />
            {t("lmx.error")}
          </p>
        ) : !data ? (
          <Skeleton className="h-32 w-full" />
        ) : selected.length === 0 ? (
          <p className="cs-empty">{t("lmx.pickCategory")}</p>
        ) : materials.length === 0 ? (
          <p className="cs-empty">{t("lmx.none")}</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {materials.map((m) => (
              <li key={m.id}>
                <Link
                  href={`/practice/materials/${m.id}`}
                  className="flex h-full flex-col gap-2 rounded-xl border border-[var(--cs-border)] p-3 transition-colors hover:border-[var(--cs-accent)] hover:bg-[var(--cs-soft)]"
                  aria-label={t("lmx.openMaterial", { title: m.title })}
                  data-testid="lm-material"
                >
                  <span className="truncate font-semibold text-[var(--cs-title)]">{m.title}</span>
                  <span className="flex flex-wrap gap-1.5">
                    {m.shown.map((c) => (
                      <span key={c} className="cs-chip">
                        <span lang="ja">{CATS.find((x) => x.id === c)?.ja}</span> {nf.format(m.category_counts[c] ?? 0)}
                      </span>
                    ))}
                  </span>
                  {m.folder_path && <span className="truncate text-xs text-[var(--cs-muted)]">{m.folder_path}</span>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function CatToggle({ id, ja, on, count, onToggle, nf }: { id: Cat; ja: string; on: boolean; count: number | undefined; onToggle: () => void; nf: Intl.NumberFormat }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onToggle}
      data-testid={`lm-cat-${id}`}
      className={cn("cs-cat items-center! text-left", on && "cs-cat-on")}
    >
      <span className={cn("grid size-5 shrink-0 place-items-center rounded-md border", on ? "border-[#a94b3f] bg-[#a94b3f] text-white" : "border-[var(--cs-border)]")}>
        {on ? <Check className="size-3.5" aria-hidden /> : <Plus className="size-3 text-[var(--cs-muted)]" aria-hidden />}
      </span>
      <span lang="ja" className="font-serif-jp text-lg text-[var(--cs-title)]">
        {ja}
      </span>
      <span className="flex-1 text-sm">{t(k(`lmx.cat.${id}`))}</span>
      <span className="text-xs tabular-nums text-[var(--cs-muted)]">{count === undefined ? "…" : t("lmx.q", { n: nf.format(count) })}</span>
    </button>
  );
}
