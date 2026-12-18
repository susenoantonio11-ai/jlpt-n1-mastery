"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { House } from "lucide-react";
import { NAV, NAV_SETTINGS, isNavActive, type NavLink } from "@/lib/navigation";
import { useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";

/** Judul halaman aktif di kiri topbar (ikon rumah + nama menu), diambil dari struktur sidebar yang sama. */
export function TopbarTitle() {
  const pathname = usePathname();
  const { t } = useI18n();
  const links: NavLink[] = [...NAV.flatMap((e) => (e.kind === "group" ? e.items : [e])), NAV_SETTINGS];
  const active = links.find((l) => isNavActive(pathname, l));
  return (
    <div className="manabi-topbar-title">
      <Link href="/dashboard" aria-label={t("nav.toDashboard")} className="manabi-topbar-home">
        <House className="size-[18px]" strokeWidth={1.9} aria-hidden />
      </Link>
      {active && <span className="truncate">{t(`nav.item.${active.id}` as I18nKey)}</span>}
    </div>
  );
}
