"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useAuth } from "@/components/auth/auth-provider";
import { NAV, NAV_SETTINGS, isNavActive, navFor, type NavGroup, type NavLink } from "@/lib/navigation";
import { useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";

const OPEN_STORAGE_KEY = "manabi.sidebar.groups";

/**
 * Sidebar MANABI: Dashboard, Studio Class, Manabi Sensei, Studio Perpustakaan, Resources Studio,
 * My Journey, lalu Setting di bawah. Grup bisa dilipat (aria-expanded, tombol asli sehingga
 * Enter/Space berfungsi). Grup yang memuat route aktif dibuka otomatis.
 */
export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { t } = useI18n();
  const { user } = useAuth();
  const nav = navFor(user?.role);
  const [open, setOpen] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(NAV.flatMap((e) => (e.kind === "group" ? [[e.id, e.defaultOpen]] : []))),
  );

  // Pulihkan pilihan buka/tutup terakhir setelah mount (render server selalu default)
  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(OPEN_STORAGE_KEY) ?? "null");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- memulihkan preferensi dari localStorage setelah hydration
      if (saved && typeof saved === "object") setOpen((s) => ({ ...s, ...saved }));
    } catch {
      // abaikan, pakai default
    }
  }, []);

  // Grup yang memuat halaman aktif dibuka otomatis saat route berubah, tetapi tetap bisa dilipat
  useEffect(() => {
    const ids = NAV.flatMap((e) => (e.kind === "group" && e.items.some((l) => isNavActive(pathname, l)) ? [e.id] : []));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sinkron dengan route aktif
    if (ids.length) setOpen((s) => (ids.every((id) => s[id]) ? s : { ...s, ...Object.fromEntries(ids.map((id) => [id, true])) }));
  }, [pathname]);

  const toggle = (id: string) =>
    setOpen((s) => {
      const next = { ...s, [id]: !s[id] };
      try {
        window.localStorage.setItem(OPEN_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // abaikan
      }
      return next;
    });

  const item = (link: NavLink, sub = false) => {
    const active = isNavActive(pathname, link);
    const Icon = link.icon;
    return (
      <Link
        key={link.id}
        href={link.href}
        onClick={onNavigate}
        aria-current={active ? "page" : undefined}
        data-active={active}
        data-testid={`nav-${link.id}`}
        className={`manabi-sidebar-item group${sub ? " manabi-sidebar-sub" : ""}`}
      >
        <Icon className="manabi-sidebar-icon shrink-0" strokeWidth={1.7} />
        <span className="flex-1 truncate">{t(`nav.item.${link.id}` as I18nKey)}</span>
      </Link>
    );
  };

  const group = (g: NavGroup) => {
    const hasActive = g.items.some((l) => isNavActive(pathname, l));
    const expanded = !!open[g.id];
    const Icon = g.icon;
    const panelId = `nav-group-${g.id}`;
    return (
      <div key={g.id} className="manabi-sidebar-group" data-testid={`nav-group-${g.id}`}>
        <button
          type="button"
          className="manabi-sidebar-toggle"
          aria-expanded={expanded}
          aria-controls={panelId}
          data-has-active={hasActive}
          onClick={() => toggle(g.id)}
        >
          <Icon className="manabi-sidebar-icon shrink-0" strokeWidth={1.8} />
          <span className="flex-1 truncate text-left">{t(`nav.group.${g.id}` as I18nKey)}</span>
          <ChevronDown className="manabi-sidebar-chevron size-4 shrink-0" aria-hidden />
        </button>
        <div id={panelId} className="manabi-sidebar-subnav" hidden={!expanded}>
          {g.items.map((l) => item(l, true))}
        </div>
      </div>
    );
  };

  return (
    <nav aria-label={t("nav.mainNav")} className="manabi-sidebar-nav">
      {nav.map((e) => (e.kind === "group" ? group(e) : <div key={e.id} className="manabi-sidebar-single">{item(e)}</div>))}
      <div className="manabi-sidebar-single manabi-sidebar-settings">{item(NAV_SETTINGS)}</div>
    </nav>
  );
}
