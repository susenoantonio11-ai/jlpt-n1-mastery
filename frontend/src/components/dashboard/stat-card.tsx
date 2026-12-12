import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";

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
      <CardContent className="flex flex-col gap-2 px-5">
        <div className="text-muted-foreground flex items-center justify-between text-sm">
          <span>{label}</span>
          <Icon className="size-4" aria-hidden />
        </div>
        <div className="text-2xl font-semibold tracking-tight tabular-nums">{value}</div>
        {sub && <div className="text-muted-foreground text-xs">{sub}</div>}
        {children}
      </CardContent>
    </Card>
  );
}
