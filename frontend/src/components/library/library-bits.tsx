"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { ORIGIN_LABEL } from "@/lib/library-schemas";
import type { z } from "zod";
import type { libQuestionSchema } from "@/lib/library-schemas";
import { useI18n } from "@/lib/i18n/auth-i18n";
import { learnerQuestionPath } from "@/lib/question-links";

export function OriginTag({ origin }: { origin: string | null }) {
  const { t: tx } = useI18n();
  if (!origin) return <Badge variant="outline">{tx("kj.belum_ada_info")}</Badge>;
  return (
    <Badge
      variant={origin === "user" ? "secondary" : "outline"}
      className={origin === "ai_generated" ? "border-amber-400 text-amber-700" : undefined}
    >
      {ORIGIN_LABEL[origin] ?? origin}
    </Badge>
  );
}

export function QuestionLinks({ items }: { items: z.infer<typeof libQuestionSchema>[] }) {
  const { t: tx } = useI18n();
  if (!items.length) return <p className="text-muted-foreground text-sm">{tx("kj.belum_muncul_di_soal")}</p>;
  return (
    <ul className="divide-y rounded-md border text-sm">
      {items.map((q) => (
        <li key={q.id}>
          <Link href={learnerQuestionPath(q.id)} className="hover:bg-muted/50 block p-2">
            <span className="text-muted-foreground mr-2 font-mono text-xs">{q.code}</span>
            {q.folder_name && <span className="text-muted-foreground mr-2 text-xs">📁 {q.folder_name}</span>}
            <span lang="ja" className="line-clamp-2">
              {q.stem_ja}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
