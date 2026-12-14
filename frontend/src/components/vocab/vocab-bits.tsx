"use client";

import { Bookmark, BookmarkCheck, Volume2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LEVEL_TONE } from "@/lib/grammar-schemas";
import { speakJa } from "@/lib/speech";
import { cn } from "@/lib/utils";
import { STATUS_LABEL, STATUS_TONE } from "@/lib/vocab-schemas";
import { useI18n } from "@/lib/i18n/auth-i18n";

/** Kanji besar + bacaan hiragana dengan warna berbeda, seperti mockup. */
export function Term({ term, reading, size = "md" }: { term: string; reading: string; size?: "md" | "lg" | "xl" }) {
  const big = size === "xl" ? "text-5xl" : size === "lg" ? "text-3xl" : "text-xl";
  return (
    <span className={cn("inline-flex items-baseline gap-x-2", size !== "md" && "flex-wrap")} lang="ja">
      <span className={cn("font-jp font-semibold", big)}>{term}</span>
      {reading && reading !== term && (
        <span className={cn("text-sky-700 dark:text-sky-300", size === "md" ? "text-sm" : "text-lg")}>（{reading}）</span>
      )}
    </span>
  );
}

export function LevelBadge({ level, estimate = true }: { level: number | null; estimate?: boolean }) {
  const { t: tx } = useI18n();
  if (!level) return <Badge variant="outline">{tx("kt.tanpa_level")}</Badge>;
  return (
    <Badge className={cn("border-0", LEVEL_TONE[level]?.badge)} title={estimate ? tx("kt.level_perkiraan_bukan_daftar_resmi") : undefined}>
      N{level}
    </Badge>
  );
}

export function StatusBadge({ status }: { status: string | null }) {
  const { t: tx } = useI18n();
  if (!status) return <span className="text-muted-foreground text-xs">{tx("kt.belum_dikoleksi")}</span>;
  return <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_TONE[status])}>{STATUS_LABEL[status]}</span>;
}

export function AiTag({ origin }: { origin: string | null | undefined }) {
  const { t: tx } = useI18n();
  if (origin !== "ai_generated") return null;
  return (
    <span className="ml-1 rounded border border-amber-400 px-1 text-[10px] font-medium text-amber-700 dark:text-amber-300" title={tx("kt.dibuat_ai_perlu_dicek")}>
      AI
    </span>
  );
}

export function SpeakButton({ text, label }: { text: string; label?: string }) {
  const { t: tx } = useI18n();
  label ??= tx("kt.dengarkan");
  return (
    <Button type="button" variant="ghost" size="icon" aria-label={label} title={label} onClick={() => speakJa(text)}>
      <Volume2 className="size-4 text-blue-600" />
    </Button>
  );
}

export function BookmarkButton({ on, onToggle, disabled }: { on: boolean; onToggle: () => void; disabled?: boolean }) {
  const { t: tx } = useI18n();
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-pressed={on}
      aria-label={on ? tx("kt.hapus_bookmark") : tx("kt.bookmark")}
      title={on ? tx("kt.hapus_bookmark") : tx("kt.bookmark")}
      disabled={disabled}
      onClick={onToggle}
      data-testid="bookmark"
    >
      {on ? <BookmarkCheck className="size-4 fill-blue-600 text-blue-600" /> : <Bookmark className="size-4" />}
    </Button>
  );
}

export function ProgressBar({ pct, className }: { pct: number; className?: string }) {
  return (
    <div className={cn("bg-muted h-2 overflow-hidden rounded-full", className)}>
      <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${Math.min(100, pct)}%` }} />
    </div>
  );
}

export function Ring({ pct }: { pct: number }) {
  const { t: tx } = useI18n();
  const r = 34;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 80 80" className="size-20 shrink-0" role="img" aria-label={tx("kt.progress_pct", { pct })}>
      <circle cx="40" cy="40" r={r} className="stroke-muted" strokeWidth="8" fill="none" />
      <circle
        cx="40"
        cy="40"
        r={r}
        className="stroke-blue-600"
        strokeWidth="8"
        fill="none"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - Math.min(100, pct) / 100)}
        transform="rotate(-90 40 40)"
      />
      <text x="40" y="45" textAnchor="middle" className="fill-foreground text-[15px] font-semibold">
        {pct < 10 && pct > 0 ? pct.toFixed(1) : Math.round(pct)}%
      </text>
    </svg>
  );
}
