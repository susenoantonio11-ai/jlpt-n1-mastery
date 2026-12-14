"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAV_GROUP_LABEL, NAV_ITEMS, type NavItem } from "@/lib/navigation";
import { useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";

export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { t } = useI18n();
  const groups = Object.keys(NAV_GROUP_LABEL) as NavItem["group"][];

  return (
    <nav aria-label={t("nav.mainNav")} className="manabi-sidebar-nav">
      {groups.map((group) => (
        <div key={group} className="manabi-sidebar-group">
          <p className="manabi-sidebar-heading">
            <span>{t(`nav.group.${group}` as I18nKey) || NAV_GROUP_LABEL[group]}</span>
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
                data-active={active}
                className="manabi-sidebar-item group"
              >
                <Icon className="manabi-sidebar-icon shrink-0" strokeWidth={1.7} />
                <span className="flex-1 truncate">{t(`nav.item.${item.href}` as I18nKey)}</span>
                {item.phase > 1 && !item.ready && (
                  <span className="text-[10px] tabular-nums opacity-70" title={`Dijadwalkan di Phase ${item.phase}`}>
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
