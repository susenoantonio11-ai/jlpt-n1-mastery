"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { LEVEL_TONE } from "@/lib/grammar-schemas";
import { cn } from "@/lib/utils";
import { progressSchema, VOCAB_CHANGED_EVENT } from "@/lib/vocab-schemas";
import { ProgressBar } from "./vocab-bits";

type Progress = ReturnType<typeof progressSchema.parse>;

export function LearningProgress() {
  const [p, setP] = useState<Progress | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const on = () => setTick((t) => t + 1);
    window.addEventListener(VOCAB_CHANGED_EVENT, on);
    return () => window.removeEventListener(VOCAB_CHANGED_EVENT, on);
  }, []);
  useEffect(() => {
    api("/vocab/progress", progressSchema)
      .then(setP)
      .catch((e) => toast.error(e instanceof Error ? e.message : "Gagal memuat"));
  }, [tick]);
  if (!p) return <Skeleton className="h-80" />;
  const o = p.overview;
  const maxDue = Math.max(1, ...p.due_by_day.map((d) => d.due));
  const maxCollected = Math.max(1, ...o.levels.map((l) => l.collected));
  return (
    <div className="grid gap-4 lg:grid-cols-2" data-testid="progress">
      <section className="bg-card rounded-2xl border p-4 shadow-xs">
        <h2 className="mb-3 font-semibold">Status koleksi</h2>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          {[
            ["Baru", o.new],
            ["Sedang dipelajari", o.learning + o.familiar],
            ["Dikuasai", o.mastered],
            ["Bookmark", o.bookmarked],
            ["Manual", o.manual],
            ["Otomatis", o.automatic],
            ["Jatuh tempo", o.due_now],
            ["Direview hari ini", o.reviewed_today],
          ].map(([k, v]) => (
            <div key={k} className="rounded-lg border p-3">
              <dt className="text-muted-foreground text-xs">{k}</dt>
              <dd className="text-xl font-semibold">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="text-muted-foreground mt-3 text-xs">
          Progress = kata berstatus Dikuasai dibanding seluruh database ({o.mastered}/{o.database_total}, {o.progress_pct}%). Kata otomatis dianggap dikuasai saat interval
          review SM-2 mencapai 21 hari, atau saat kamu menandainya sendiri.
        </p>
      </section>
      <section className="bg-card rounded-2xl border p-4 shadow-xs">
        <h2 className="mb-3 font-semibold">Distribusi level JLPT</h2>
        <ul className="space-y-3" data-testid="level-distribution">
          {o.levels.map((l) => (
            <li key={l.level} className="text-sm">
              <div className="mb-1 flex items-center gap-2">
                <span className={cn("size-2.5 rounded-full", LEVEL_TONE[l.level].dot)} />
                <span className="w-8 font-semibold">{l.code}</span>
                <span className="text-muted-foreground">
                  {l.collected} dikoleksi · {l.mastered} dikuasai dari {l.database_total} kata ({l.sets} set)
                </span>
              </div>
              <div className="flex gap-2">
                <div className="bg-muted h-2 flex-1 overflow-hidden rounded-full" title="Porsi koleksi">
                  <div className={cn("h-full", LEVEL_TONE[l.level].dot)} style={{ width: `${(l.collected / maxCollected) * 100}%` }} />
                </div>
                <ProgressBar pct={l.database_total ? (100 * l.mastered) / l.database_total : 0} className="flex-1" />
              </div>
            </li>
          ))}
          {o.no_level > 0 && <li className="text-muted-foreground text-sm">{o.no_level} kata tanpa level</li>}
        </ul>
        <p className="text-muted-foreground mt-2 text-xs">Bar kiri: jumlah koleksi. Bar hijau: dikuasai dibanding total kata level itu.</p>
      </section>
      <section className="bg-card rounded-2xl border p-4 shadow-xs lg:col-span-2">
        <h2 className="mb-3 font-semibold">Jadwal review 7 hari ke depan</h2>
        <div className="flex h-40 items-end gap-3" data-testid="due-chart">
          {p.due_by_day.map((d, k) => (
            <div key={d.date} className="flex flex-1 flex-col items-center gap-1">
              <span className="text-xs font-medium">{d.due}</span>
              <div className="w-full rounded-t-md bg-blue-500" style={{ height: `${(d.due / maxDue) * 110}px`, minHeight: d.due ? 4 : 1 }} />
              <span className="text-muted-foreground text-[11px]">
                {k === 0 ? "Hari ini" : new Date(d.date).toLocaleDateString("id-ID", { weekday: "short", day: "numeric" })}
              </span>
            </div>
          ))}
        </div>
        <p className="text-muted-foreground mt-2 text-xs">Kolom Hari ini termasuk kartu yang sudah terlambat.</p>
      </section>
    </div>
  );
}
