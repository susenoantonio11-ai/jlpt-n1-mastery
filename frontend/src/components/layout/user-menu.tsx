"use client";

import Link from "next/link";
import { ChevronDown, LogOut, Settings } from "lucide-react";
import { useAuth } from "@/components/auth/auth-provider";
import { useI18n } from "@/lib/i18n/auth-i18n";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

function useInitials() {
  const { user } = useAuth();
  return (user?.display_name ?? "?")
    .split(/\s+/)
    .map((s) => s[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

function AccountItems() {
  const { user, logout } = useAuth();
  const { t } = useI18n();
  return (
    <>
      <DropdownMenuLabel className="flex flex-col">
        <span className="truncate">{user?.display_name}</span>
        <span className="text-muted-foreground truncate text-xs font-normal">{user?.email}</span>
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuItem asChild>
        <Link href="/settings">
          <Settings className="size-4" /> {t("nav.settings")}
        </Link>
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => void logout()}>
        <LogOut className="size-4" /> {t("nav.logout")}
      </DropdownMenuItem>
    </>
  );
}

/** Menu akun ringkas di topbar (hanya layar kecil, karena di desktop profil ada di puncak sidebar). */
export function UserMenu({ className }: { className?: string }) {
  const { user } = useAuth();
  const { t } = useI18n();
  const initials = useInitials();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className={`manabi-topbar-user h-9 gap-2 px-1.5 ${className ?? ""}`} aria-label={t("nav.account")}>
          <Avatar className="size-7">
            <AvatarFallback className="text-xs">{initials}</AvatarFallback>
          </Avatar>
          <span className="hidden max-w-32 truncate text-sm sm:inline">{user?.display_name}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <AccountItems />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Profil pengguna di puncak sidebar: nama dan email asli dari sesi, membuka menu akun yang sama. */
export function SidebarProfile() {
  const { user } = useAuth();
  const { t } = useI18n();
  const initials = useInitials();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="manabi-sidebar-profile" aria-label={t("nav.account")} data-testid="sidebar-profile">
          <span className="manabi-sidebar-avatar" aria-hidden>
            {initials}
          </span>
          <span className="min-w-0 flex-1 text-left">
            <span className="manabi-sidebar-profile-name">{user?.display_name ?? "…"}</span>
            <span className="manabi-sidebar-profile-sub">{user?.email ?? ""}</span>
          </span>
          <ChevronDown className="size-4 shrink-0 opacity-60" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <AccountItems />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
