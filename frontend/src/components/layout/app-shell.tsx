"use client";

import { Suspense, useState, type ReactNode } from "react";
import { Menu } from "lucide-react";
import { CollectProvider } from "@/components/collect/collect-provider";
import { useAuth } from "@/components/auth/auth-provider";
import { GlobalHeaderControls } from "@/components/common/global-header-controls";
import { I18nProvider, useI18n } from "@/lib/i18n/auth-i18n";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Brand } from "./brand";
import { MomijiLineArt } from "./momiji-line-art";
import { SidebarNav } from "./sidebar-nav";
import { NotificationBell } from "./notification-bell";
import { TopbarTitle } from "./topbar-title";
import { UserMenu } from "./user-menu";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <I18nProvider>
      <AppShellInner>{children}</AppShellInner>
    </I18nProvider>
  );
}

function AppShellInner({ children }: { children: ReactNode }) {
  const { status, error, reload } = useAuth();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  return (
    <CollectProvider>
    <div className="flex min-h-svh">
      <aside className="manabi-sidebar sticky top-0 isolate hidden h-svh shrink-0 flex-col overflow-x-hidden overflow-y-auto border-r lg:flex">
        <Brand />
        <Suspense fallback={null}>
          <SidebarNav />
        </Suspense>
        {/* Ornamen momiji line-art di dasar sidebar, ikut menggulir di bawah menu sehingga tidak menutupinya */}
        <MomijiLineArt className="manabi-sidebar-ornament" />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Topbar desain Dashboard Momiji: judul halaman di kiri; notifikasi, bahasa, tema, dan akun di kanan */}
        <header className="manabi-topbar sticky top-0 z-30 flex h-14 items-center gap-2 border-b px-4 sm:px-6">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="manabi-topbar-menu lg:hidden" aria-label={t("nav.openNav")}>
                <Menu className="size-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="manabi-sidebar w-[var(--sb-width)] gap-0 overflow-y-auto p-0">
              <SheetHeader className="sr-only">
                <SheetTitle>{t("nav.navTitle")}</SheetTitle>
                <SheetDescription>{t("nav.navDesc")}</SheetDescription>
              </SheetHeader>
              <Brand />
              <Suspense fallback={null}>
                <SidebarNav onNavigate={() => setOpen(false)} />
              </Suspense>
              <MomijiLineArt className="manabi-sidebar-ornament" />
            </SheetContent>
          </Sheet>
          <Suspense fallback={<div className="flex-1" />}>
            <TopbarTitle />
          </Suspense>
          <Suspense fallback={null}>
            <NotificationBell />
          </Suspense>
          <GlobalHeaderControls />
          <UserMenu />
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {status === "loading" && (
            <div className="text-muted-foreground flex h-64 items-center justify-center gap-2 text-sm">
              <Spinner /> {t("nav.loadingSession")}
            </div>
          )}
          {status === "error" && (
            <div className="mx-auto mt-16 max-w-md text-center">
              <p className="font-medium">{t("nav.sessionError")}</p>
              <p className="text-muted-foreground mt-1 text-sm">{error}</p>
              <Button className="mt-4" variant="outline" onClick={() => void reload()}>
                {t("nav.retry")}
              </Button>
            </div>
          )}
          {status === "authenticated" && <div className="mx-auto w-full max-w-7xl">{children}</div>}
        </main>
      </div>
    </div>
    </CollectProvider>
  );
}
