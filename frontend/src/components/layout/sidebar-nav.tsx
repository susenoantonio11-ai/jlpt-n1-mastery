"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAV_GROUP_LABEL, NAV_ITEMS, type NavItem } from "@/lib/navigation";
import { cn } from "@/lib/utils";

export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const groups = Object.keys(NAV_GROUP_LABEL) as NavItem["group"][];

  return (
    <nav aria-label="Navigasi utama" className="flex flex-col gap-5">
      {groups.map((group) => (
        <div key={group} className="flex flex-col gap-0.5">
          <p className="px-3 pb-1 text-[11px] font-bold tracking-[0.1em] text-[#C62835] uppercase dark:text-[#F08A98]">
            {NAV_GROUP_LABEL[group]}
          </p>
          {NAV_ITEMS.filter((i) => i.group === group).map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-[#C62835]/40 focus-visible:outline-none",
                  active
                    ? "bg-[#C62835] font-semibold text-white shadow-[0_6px_16px_rgb(198_40_53/0.22)]"
                    : "text-sidebar-foreground/80 hover:bg-[#C62835]/8 hover:text-[#C62835] dark:hover:bg-[#C62835]/15 dark:hover:text-[#F6C3CC]",
                )}
              >
                <Icon className="size-[17px] shrink-0" strokeWidth={1.8} />
                <span className="flex-1 truncate">{item.label}</span>
                {item.phase > 1 && !item.ready && (
                  <span className={cn("text-[10px] tabular-nums", active ? "text-white/80" : "text-muted-foreground")} title={`Dijadwalkan di Phase ${item.phase}`}>
                    P{item.phase}
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
