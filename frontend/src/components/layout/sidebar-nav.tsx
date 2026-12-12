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
          <p className="text-muted-foreground px-3 pb-1 text-[11px] font-medium tracking-wider uppercase">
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
                  "group flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
                  active
                    ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                    : "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
                )}
              >
                <Icon className="size-4 shrink-0" />
                <span className="flex-1 truncate">{item.label}</span>
                {item.phase > 1 && !item.ready && (
                  <span className="text-muted-foreground text-[10px] tabular-nums" title={`Dijadwalkan di Phase ${item.phase}`}>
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
