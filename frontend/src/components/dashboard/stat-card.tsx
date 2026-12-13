import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";

/** Kartu statistik dashboard MANABI: ikon merah di kiri, nilai besar, dan hiasan sakura samar. */
export function StatCard({
  label,
  value,
  sub,
  icon: Icon,
  children,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  icon: LucideIcon;
  children?: ReactNode;
}) {
  return (
    <Card className="gap-2 bg-[#fff9f4]/60 py-3 backdrop-blur-sm dark:bg-[#24181c]/72">
      <span aria-hidden className="pointer-events-none absolute top-2 right-3 text-base leading-none text-[#F4B7C5]/60 select-none">
        ✿
      </span>
      <CardContent className="flex items-center gap-3 px-4">
        <span className="bg-primary/10 text-primary grid size-8 shrink-0 place-items-center rounded-lg">
          <Icon className="size-4" strokeWidth={2} aria-hidden />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-xs font-semibold">{label}</span>
          <div className="text-xl leading-tight font-bold tracking-tight tabular-nums">{value}</div>
          {sub && <div className="text-muted-foreground truncate text-[11px]" title={typeof sub === "string" ? sub : undefined}>{sub}</div>}
          {children}
        </div>
      </CardContent>
    </Card>
  );
}
