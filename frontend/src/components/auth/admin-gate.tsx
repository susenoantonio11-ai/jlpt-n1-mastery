"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ShieldAlert } from "lucide-react";
import { useAuth } from "@/components/auth/auth-provider";
import { Skeleton } from "@/components/ui/skeleton";
import { useI18n } from "@/lib/i18n/auth-i18n";

/**
 * Halaman khusus admin (Content Studio, Document Import). Role dibaca dari sesi backend (/users/me), bukan
 * localStorage. Ini hanya UX: backend tetap menolak setiap API admin dengan 403 untuk user biasa.
 */
export function AdminGate({ children }: { children: ReactNode }) {
  const { user, status } = useAuth();
  const { t } = useI18n();
  if (status === "loading" || (status === "authenticated" && !user)) {
    return <Skeleton className="h-96 w-full rounded-3xl" />;
  }
  if (user?.role !== "admin") {
    return (
      <section
        role="alert"
        data-testid="access-denied"
        className="mx-auto mt-16 max-w-lg rounded-3xl border border-[#ead8cf] bg-[#fffaf4] p-8 text-center shadow-sm dark:border-white/10 dark:bg-white/5"
      >
        <span className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-[#f7e6e1] text-[#a94b3f] dark:bg-white/10 dark:text-[#ffb3b9]">
          <ShieldAlert className="size-7" aria-hidden />
        </span>
        <p className="text-xs font-semibold tracking-[0.2em] text-[#a94b3f] uppercase dark:text-[#ffb3b9]">403</p>
        <h1 className="mt-1 font-serif text-2xl font-semibold text-[#3a2f2a] dark:text-white">{t("cs.denied.title")}</h1>
        <p className="mt-2 text-sm text-[#6b5d55] dark:text-white/75">{t("cs.denied.body")}</p>
        <Link
          href="/practice"
          className="mt-6 inline-flex h-10 items-center rounded-full bg-[#a94b3f] px-5 text-sm font-semibold text-white hover:brightness-105"
        >
          {t("cs.denied.back")}
        </Link>
      </section>
    );
  }
  return <>{children}</>;
}
