import { ManabiLogo } from "@/components/brand/manabi-logo";

/** Logo horizontal MANABI di sidebar, tepat di bawah profil pengguna. Memakai komponen logo tunggal. */
export function Brand() {
  return (
    <div className="manabi-sidebar-brand">
      <ManabiLogo size="sm" href="/dashboard" label="MANABI, 学び続ける、成長する. Ke dashboard" testId="sidebar-logo" />
    </div>
  );
}
