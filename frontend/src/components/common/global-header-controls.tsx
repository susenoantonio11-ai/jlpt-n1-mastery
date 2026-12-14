"use client";

import { LanguageSwitcher } from "@/components/auth/language-select";
import { ThemeToggle } from "@/components/common/theme-toggle";
import { cn } from "@/lib/utils";

/**
 * Kontrol global kanan atas: pemilih bahasa lalu pengganti tema, sejajar horizontal.
 * Satu komponen untuk semua halaman (topbar AppShell dan panel login/register).
 * Bahasa dari satu I18nProvider (localStorage "manabi.locale"), tema dari next-themes (localStorage "theme").
 */
export function GlobalHeaderControls({ className }: { className?: string }) {
  return (
    <div className={cn("manabi-header-controls", className)} data-testid="header-controls">
      <LanguageSwitcher />
      <ThemeToggle />
    </div>
  );
}
