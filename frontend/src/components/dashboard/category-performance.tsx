import { CATEGORY_LABEL } from "@/lib/labels";
import type { Dashboard } from "@/lib/schemas";

// Satu seri (akurasi) -> bar horizontal sederhana dengan label nilai langsung, tanpa legend.
export function CategoryPerformance({ data }: { data: Dashboard["category_performance"] }) {
  return (
    <ul className="flex flex-col gap-4">
      {data.map((c) => {
        const label = CATEGORY_LABEL[c.category];
        const pct = c.accuracy_pct;
        return (
          <li key={c.category} className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className="font-medium">
                {label.id} <span className="jp text-muted-foreground text-xs font-normal" lang="ja">{label.ja}</span>
              </span>
              <span className="tabular-nums">
                {pct === null ? (
                  <span className="text-muted-foreground text-xs">
                    {c.available === 0 ? "Belum ada soal" : "Belum dikerjakan"}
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
              aria-label={`Akurasi ${label.id}`}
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
