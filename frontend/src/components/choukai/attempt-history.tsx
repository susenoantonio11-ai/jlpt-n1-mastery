"use client";

import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/api";
import { attemptSummarySchema, clock, type AttemptSummary } from "@/lib/choukai-schemas";
import { useI18n } from "@/lib/i18n/auth-i18n";
import { z } from "zod";

/** Riwayat Exam Mode yang sudah dikumpulkan untuk satu materi (dari database). */
export function AttemptHistory({ examId }: { examId: string }) {
  const { t, locale } = useI18n();
  const [items, setItems] = useState<AttemptSummary[] | null>(null);

  useEffect(() => {
    api(`/choukai/exams/${examId}/attempts`, z.array(attemptSummarySchema))
      .then((xs) => setItems(xs.filter((x) => x.mode === "exam")))
      .catch(() => setItems([]));
  }, [examId]);

  if (items == null) return null;
  return (
    <Card className="mb-4" data-testid="attempt-history">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <History className="text-primary size-4" /> {t("choukai.historyTitle")}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("choukai.historyEmpty")}</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-muted-foreground text-left text-xs">
              <tr>
                <th className="py-1 font-normal">{t("choukai.historyDate")}</th>
                <th className="py-1 font-normal">{t("choukai.historyScore")}</th>
                <th className="py-1 font-normal">{t("choukai.historyAnswered")}</th>
                <th className="py-1 font-normal">{t("choukai.historyDuration")}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((a) => {
                const secs = a.submitted_at
                  ? Math.round((new Date(a.submitted_at).getTime() - new Date(a.started_at).getTime()) / 1000)
                  : null;
                return (
                  <tr key={a.id} className="border-t">
                    <td className="py-1.5">
                      {new Date(a.submitted_at ?? a.started_at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}
                    </td>
                    <td className="py-1.5 font-medium tabular-nums">
                      {a.accuracy == null ? "–" : `${Math.round(a.accuracy * 100)}%`}
                      <span className="text-muted-foreground font-normal"> ({a.correct ?? 0}/{a.with_key ?? 0})</span>
                    </td>
                    <td className="py-1.5 tabular-nums">{a.answered}/{a.total_questions}</td>
                    <td className="py-1.5 tabular-nums">{clock(secs)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}
