"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useAuth } from "@/components/auth/auth-provider";

/** Tautan ke halaman admin (Question Bank, File Manager). Untuk learner hanya teks biasa, tanpa tautan mati. */
export function AdminLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const { user } = useAuth();
  if (user?.role !== "admin") return <span>{children}</span>;
  return (
    <Link href={href} className={className}>
      {children}
    </Link>
  );
}
