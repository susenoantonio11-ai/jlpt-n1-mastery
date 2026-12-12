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
    <Card className="gap-3 py-5">
      <span aria-hidden className="pointer-events-none absolute top-3 right-4 text-[22px] leading-none text-[#F4B7C5]/60 select-none">
        ✿
      </span>
      <CardContent className="flex gap-3.5 px-5">
        <span className="bg-primary/10 text-primary grid size-10 shrink-0 place-items-center rounded-xl">
          <Icon className="size-5" strokeWidth={2} aria-hidden />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="text-sm font-semibold">{label}</span>
          <div className="text-[26px] leading-tight font-bold tracking-tight tabular-nums">{value}</div>
          {sub && <div className="text-muted-foreground text-xs leading-relaxed">{sub}</div>}
          {children}
        </div>
      </CardContent>
    </Card>
  );
}
