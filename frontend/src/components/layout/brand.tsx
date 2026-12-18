"use client";

import { ManabiLogo } from "@/components/brand/manabi-logo";
import { useI18n } from "@/lib/i18n/auth-i18n";

/**
 * Logo sidebar (desain Dashboard Momiji yang disetujui): daun momiji merah, wordmark MANABI saja,
 * dan slogan Jepang terpisah di bawahnya. Tidak ada 学び di samping wordmark.
 */
export function Brand() {
  const { t } = useI18n();
  return (
    <div className="manabi-sidebar-brand">
      <ManabiLogo size="sm" mark="leaf" href="/dashboard" label={`MANABI, 学び続ける、成長する. ${t("nav.toDashboard")}`} testId="sidebar-logo" />
    </div>
  );
}
