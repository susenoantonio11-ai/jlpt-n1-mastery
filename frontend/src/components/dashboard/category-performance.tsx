"use client";

import { CATEGORY_LABEL, categoryName } from "@/lib/labels";
import { useI18n } from "@/lib/i18n/auth-i18n";
import type { Dashboard } from "@/lib/schemas";

// Satu seri (akurasi) -> bar horizontal sederhana dengan label nilai langsung, tanpa legend.
export function CategoryPerformance({ data }: { data: Dashboard["category_performance"] }) {
  const { t, locale } = useI18n();
  return (
    <ul className="flex flex-col gap-4">
      {data.map((c) => {
        const label = CATEGORY_LABEL[c.category];
        const name = categoryName(c.category, locale);
        const pct = c.accuracy_pct;
        return (
          <li key={c.category} className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className="font-medium">
                {name}{" "}
                {locale !== "ja" && <span className="jp text-muted-foreground text-xs font-normal" lang="ja">{label.ja}</span>}
              </span>
              <span className="tabular-nums">
                {pct === null ? (
                  <span className="text-muted-foreground text-xs">
                    {c.available === 0 ? t("dash.noQuestions") : t("dash.notAttempted")}
                  </span>
                ) : (
                  <>
                    <span className="font-semibold">{pct.toFixed(0)}%</span>
                    <span className="text-muted-foreground text-xs"> · {c.correct}/{c.answered}</span>
                  </>
                )}
              </span>
            </div>
            <div
              className="bg-muted h-2 overflow-hidden rounded-full"
              role="meter"
              aria-label={t("dash.accuracyOf", { name })}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct ?? 0}
            >
              <div className="manabi-meter-fill h-full rounded-full bg-[var(--series-correct)]" style={{ width: `${pct ?? 0}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
