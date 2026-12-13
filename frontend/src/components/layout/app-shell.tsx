"use client";

import { Suspense, useState, type ReactNode } from "react";
import { Menu } from "lucide-react";
import { CollectProvider } from "@/components/collect/collect-provider";
import { useAuth } from "@/components/auth/auth-provider";
import { ThemeToggle } from "@/components/common/theme-toggle";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { SakuraBranch } from "@/components/brand/sakura-branch";
import { Brand } from "./brand";
import { SidebarNav } from "./sidebar-nav";
import { UserMenu } from "./user-menu";

export function AppShell({ children }: { children: ReactNode }) {
  const { status, error, reload } = useAuth();
  const [open, setOpen] = useState(false);

  return (
    <CollectProvider>
    <div className="flex min-h-svh">
      <aside className="bg-sidebar border-sidebar-border sticky top-0 isolate hidden h-svh w-64 shrink-0 flex-col gap-6 overflow-x-hidden overflow-y-auto border-r px-3 py-5 backdrop-blur-xl lg:flex">
        {/* Dekorasi sakura dan pola ombak seigaiha, murni hiasan di belakang menu */}
        <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden opacity-90 dark:opacity-25">
          <SakuraBranch className="absolute -top-4 -right-16 w-36 rotate-[200deg] opacity-70" flip />
          <div className="manabi-seigaiha absolute inset-x-0 bottom-0 h-40" />
          <SakuraBranch className="absolute -bottom-2 -left-10 w-44 -rotate-[28deg]" />
        </div>
        <Brand />
        <Suspense fallback={null}>
          <SidebarNav />
        </Suspense>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="manabi-topbar bg-background/55 sticky top-0 z-30 flex h-14 items-center gap-2 border-b px-4 backdrop-blur sm:px-6">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="manabi-topbar-menu lg:hidden" aria-label="Buka navigasi">
                <Menu className="size-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-72 gap-6 px-3 py-5">
              <SheetHeader className="sr-only">
                <SheetTitle>Navigasi</SheetTitle>
                <SheetDescription>Menu utama aplikasi</SheetDescription>
              </SheetHeader>
              <Brand />
              <Suspense fallback={null}>
                <SidebarNav onNavigate={() => setOpen(false)} />
              </Suspense>
            </SheetContent>
          </Sheet>
          <div className="flex-1" />
          <div className="manabi-topbar-pill flex items-center gap-1 rounded-full">
            <ThemeToggle />
            <UserMenu />
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {status === "loading" && (
            <div className="text-muted-foreground flex h-64 items-center justify-center gap-2 text-sm">
              <Spinner /> Memuat sesi…
            </div>
          )}
          {status === "error" && (
            <div className="mx-auto mt-16 max-w-md text-center">
              <p className="font-medium">Tidak dapat memuat sesi</p>
              <p className="text-muted-foreground mt-1 text-sm">{error}</p>
              <Button className="mt-4" variant="outline" onClick={() => void reload()}>
                Coba lagi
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
