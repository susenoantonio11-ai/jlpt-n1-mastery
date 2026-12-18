"use client";

import { BookOpen, BookOpenText, Headphones, Languages, SquareLibrary, type LucideIcon } from "lucide-react";
import { CATEGORY_LABEL, categoryName } from "@/lib/labels";
import { useI18n } from "@/lib/i18n/auth-i18n";
import type { Category, Dashboard } from "@/lib/schemas";

const ICON: Record<Category, LucideIcon> = {
  kanji: SquareLibrary,
  vocabulary: Languages,
  grammar: BookOpenText,
  reading: BookOpen,
  listening: Headphones,
};

/**
 * Performance by Category (desain Dashboard Momiji): cincin akurasi keseluruhan di kiri, lalu satu baris per
 * kategori JLPT dengan bar akurasi dan status. Semua angka dari /dashboard/summary.
 */
export function CategoryPerformance({ data, overall }: { data: Dashboard["category_performance"]; overall: number | null }) {
  const { t, locale } = useI18n();
  const r = 42;
  const c = 2 * Math.PI * r;
  const pct = overall ?? 0;
  return (
    <div className="manabi-cat">
      <div
        className="manabi-cat-ring"
        role="meter"
        aria-label={t("dash.overallAccuracy")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pct)}
      >
        <svg viewBox="0 0 100 100" aria-hidden>
          <circle cx="50" cy="50" r={r} className="manabi-cat-ring-track" />
          {overall !== null && (
            <circle cx="50" cy="50" r={r} className="manabi-cat-ring-fill" strokeDasharray={`${(pct / 100) * c} ${c}`} transform="rotate(-90 50 50)" />
          )}
        </svg>
        <span className="manabi-cat-ring-label">
          <b>{overall === null ? "–" : `${Math.round(overall)}%`}</b>
          <span>{t("dash.overall")}</span>
        </span>
      </div>
      <ul className="manabi-cat-list">
        {data.map((cat) => {
          const Icon = ICON[cat.category];
          const name = categoryName(cat.category, locale);
          const p = cat.accuracy_pct;
          return (
            <li key={cat.category}>
              <Icon className="manabi-cat-icon" strokeWidth={1.8} aria-hidden />
              <span className="manabi-cat-name">
                {name}
                {locale !== "ja" && (
                  <span lang="ja" className="manabi-cat-ja">
                    {CATEGORY_LABEL[cat.category].ja}
                  </span>
                )}
              </span>
              <span
                className="md-meter manabi-cat-bar"
                role="meter"
                aria-label={t("dash.accuracyOf", { name })}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={p ?? 0}
              >
                <span style={{ width: `${p ?? 0}%` }} />
              </span>
              <span className="manabi-cat-status">
                {p === null ? (
                  cat.available === 0 ? t("dash.noQuestions") : t("dash.notAttempted")
                ) : (
                  <>
                    <b>{p.toFixed(0)}%</b> · {cat.correct}/{cat.answered}
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
