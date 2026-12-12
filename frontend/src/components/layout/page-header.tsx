import type { ReactNode } from "react";

export function PageHeader({
  title,
  description,
  actions,
  accent = false,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  /** Garis merah MANABI di kiri judul (dipakai dashboard). */
  accent?: boolean;
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className={accent ? "border-l-4 border-[#C62835] pl-4 dark:border-[#E0475A]" : undefined}>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="text-muted-foreground mt-1 text-sm">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}
