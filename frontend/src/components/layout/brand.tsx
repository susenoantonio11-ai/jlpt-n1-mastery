"use client";

import { ManabiLogo } from "@/components/brand/manabi-logo";
import { useI18n } from "@/lib/i18n/auth-i18n";

/** Logo horizontal MANABI di sidebar, tepat di bawah profil pengguna. Memakai komponen logo tunggal. */
export function Brand() {
  const { t } = useI18n();
  return (
    <div className="manabi-sidebar-brand">
      <ManabiLogo size="sm" href="/dashboard" label={`MANABI, 学び続ける、成長する. ${t("nav.toDashboard")}`} testId="sidebar-logo" />
    </div>
  );
}
