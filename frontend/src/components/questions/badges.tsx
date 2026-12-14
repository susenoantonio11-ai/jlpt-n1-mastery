"use client";

import { BadgeCheck, CircleAlert, CircleHelp, FileText, Sparkles, XCircle } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { useEnumLabels } from "@/lib/i18n/enum-labels";
import { useI18n } from "@/lib/i18n/auth-i18n";
import { CATEGORY_LABEL } from "@/lib/labels";
import {
  type AnswerOrigin,
  type Verification,
} from "@/lib/question-schemas";
import type { Category } from "@/lib/schemas";

export function CategoryBadge({ category }: { category: Category }) {
  const l = CATEGORY_LABEL[category];
  const L = useEnumLabels();
  const { locale } = useI18n();
  return (
    <Badge variant="secondary">
      <span lang="ja">{l.ja}</span>
      {locale !== "ja" && <> {L.category(category)}</>}
    </Badge>
  );
}

export function DifficultyDots({ value }: { value: number }) {
  const L = useEnumLabels();
  const { t } = useI18n();
  return (
    <span className="inline-flex items-center gap-0.5" title={t("enum.difficultyTitle", { label: L.difficulty(value) })} aria-label={t("enum.difficultyAria", { value })}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} className={`size-1.5 rounded-full ${i <= value ? "bg-foreground/70" : "bg-foreground/15"}`} />
      ))}
    </span>
  );
}

export function VerificationBadge({ status }: { status: Verification }) {
  const L = useEnumLabels();
  const icon = {
    verified: <BadgeCheck />,
    needs_review: <CircleAlert />,
    unverified: <CircleHelp />,
    rejected: <XCircle />,
  }[status];
  const cls = {
    verified: "border-emerald-500/40 text-emerald-700 dark:text-emerald-400",
    needs_review: "border-amber-500/40 text-amber-700 dark:text-amber-400",
    unverified: "",
    rejected: "border-destructive/40 text-destructive",
  }[status];
  return (
    <Badge variant="outline" className={cls}>
      {icon}
      {L.verification(status)}
    </Badge>
  );
}

export function AnswerOriginBadge({ origin }: { origin: AnswerOrigin }) {
  const L = useEnumLabels();
  const icon = { source_document: <FileText />, user_verified: <BadgeCheck />, ai_suggested: <Sparkles />, unknown: <CircleHelp /> }[origin];
  const cls = origin === "ai_suggested" ? "border-violet-500/40 text-violet-700 dark:text-violet-400" : "";
  return (
    <Badge variant="outline" className={cls}>
      {icon}
      {L.answerOrigin(origin)}
    </Badge>
  );
}

export function OriginTag({ origin }: { origin: string }) {
  const L = useEnumLabels();
  const map: Record<string, { label: string; cls: string }> = {
    source: { label: "Dari sumber", cls: "" },
    ai_generated: { label: "Dibuat AI", cls: "border-violet-500/40 text-violet-700 dark:text-violet-400" },
    user: { label: "Ditulis user", cls: "" },
    analyzer: { label: "Analisis morfologi", cls: "border-sky-500/40 text-sky-700 dark:text-sky-400" },
  };
  const m = map[origin] ? { ...map[origin], label: L.origin(origin) } : { label: origin, cls: "" };
  return (
    <Badge variant="outline" className={m.cls}>
      {origin === "ai_generated" && <Sparkles />}
      {m.label}
    </Badge>
  );
}
