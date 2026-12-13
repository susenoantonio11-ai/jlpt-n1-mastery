"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MODE_LABEL } from "@/lib/labels";
import type { SessionBrief } from "@/lib/practice-schemas";

const STATUS_LABEL: Record<SessionBrief["status"], string> = {
  in_progress: "Berjalan",
  submitted: "Selesai",
  expired: "Waktu habis",
  abandoned: "Ditinggalkan",
};

export function SessionHistory({
  items,
  title,
  empty,
}: {
  items: SessionBrief[] | null;
  title: string;
  empty: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {items === null ? (
          <p className="text-muted-foreground text-sm">Memuat...</p>
        ) : items.length === 0 ? (
          <p className="text-muted-foreground text-sm">{empty}</p>
        ) : (
          <ul className="divide-y" data-testid="session-history">
            {items.map((s) => {
              const pct =
                s.correct_count !== null && s.total_questions
                  ? Math.round((s.correct_count / s.total_questions) * 100)
                  : null;
              return (
                <li
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-3"
                >
                  <div className="min-w-0">
                    <Link
                      href={s.mode === "mock" ? `/mock-exam/session/${s.id}` : `/practice/session/${s.id}`}
                      className="font-medium hover:underline"
                    >
                      {s.title}
                    </Link>
                    <p className="text-muted-foreground text-xs">
                      {MODE_LABEL[s.mode] ?? s.mode} ·{" "}
                      {new Date(s.started_at).toLocaleString("id-ID")} ·{" "}
                      {s.answered}/{s.total_questions} dijawab
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {pct !== null && (
                      <span className="text-sm font-semibold tabular-nums">
                        {pct}%
                      </span>
                    )}
                    <Badge
                      variant={
                        s.status === "in_progress" ? "default" : "secondary"
                      }
                    >
                      {STATUS_LABEL[s.status]}
                    </Badge>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
