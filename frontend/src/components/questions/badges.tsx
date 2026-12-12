import { BadgeCheck, CircleAlert, CircleHelp, FileText, Sparkles, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { CATEGORY_LABEL } from "@/lib/labels";
import {
  ANSWER_ORIGIN_LABEL,
  DIFFICULTY_LABEL,
  VERIFICATION_LABEL,
  type AnswerOrigin,
  type Verification,
} from "@/lib/question-schemas";
import type { Category } from "@/lib/schemas";

export function CategoryBadge({ category }: { category: Category }) {
  const l = CATEGORY_LABEL[category];
  return (
    <Badge variant="secondary">
      <span lang="ja">{l.ja}</span> {l.id}
    </Badge>
  );
}

export function DifficultyDots({ value }: { value: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" title={`Kesulitan: ${DIFFICULTY_LABEL[value]}`} aria-label={`Kesulitan ${value} dari 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} className={`size-1.5 rounded-full ${i <= value ? "bg-foreground/70" : "bg-foreground/15"}`} />
      ))}
    </span>
  );
}

export function VerificationBadge({ status }: { status: Verification }) {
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
      {VERIFICATION_LABEL[status]}
    </Badge>
  );
}

export function AnswerOriginBadge({ origin }: { origin: AnswerOrigin }) {
  const icon = { source_document: <FileText />, user_verified: <BadgeCheck />, ai_suggested: <Sparkles />, unknown: <CircleHelp /> }[origin];
  const cls = origin === "ai_suggested" ? "border-violet-500/40 text-violet-700 dark:text-violet-400" : "";
  return (
    <Badge variant="outline" className={cls}>
      {icon}
      {ANSWER_ORIGIN_LABEL[origin]}
    </Badge>
  );
}

export function OriginTag({ origin }: { origin: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    source: { label: "Dari sumber", cls: "" },
    ai_generated: { label: "Dibuat AI", cls: "border-violet-500/40 text-violet-700 dark:text-violet-400" },
    user: { label: "Ditulis user", cls: "" },
    analyzer: { label: "Analisis morfologi", cls: "border-sky-500/40 text-sky-700 dark:text-sky-400" },
  };
  const m = map[origin] ?? { label: origin, cls: "" };
  return (
    <Badge variant="outline" className={m.cls}>
      {origin === "ai_generated" && <Sparkles />}
      {m.label}
    </Badge>
  );
}
