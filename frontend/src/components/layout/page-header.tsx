import type { ReactNode } from "react";

export function PageHeader({
  title,
  description,
  actions,
  accent = false,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Garis merah MANABI di kiri judul (dipakai dashboard). */
  accent?: boolean;
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className={accent ? "border-l-4 border-[#bd252d] pl-4 dark:border-[#e0505b]" : undefined}>
        <h1 className={accent ? "font-serif text-2xl font-semibold tracking-tight text-[#2a1a22] sm:text-[32px] dark:text-[#f6ecee]" : "text-2xl font-semibold tracking-tight"}>{title}</h1>
        {description && <p className={accent ? "mt-1 text-sm font-medium text-[#5b4a4e] dark:text-[#eadde0]" : "text-muted-foreground mt-1 text-sm"}>{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}
