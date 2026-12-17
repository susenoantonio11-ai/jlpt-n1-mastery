"use client";

import { Badge } from "@/components/ui/badge";
import type { ChoukaiStatus } from "@/lib/choukai-schemas";
import { useI18n } from "@/lib/i18n/auth-i18n";
import { cn } from "@/lib/utils";

export function StatusBadge({ status }: { status: ChoukaiStatus }) {
  const { t } = useI18n();
  return (
    <Badge
      variant="outline"
      className={cn(
        status === "needs_review" && "border-amber-300 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200",
        status === "ready" && "border-sky-300 bg-sky-50 text-sky-800 dark:bg-sky-950/40 dark:text-sky-200",
        status === "published" && "border-emerald-300 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200",
      )}
    >
      {t(`choukai.status.${status}`)}
    </Badge>
  );
}
