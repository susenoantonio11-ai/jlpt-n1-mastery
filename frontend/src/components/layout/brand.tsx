import Link from "next/link";
import { ManabiMark } from "@/components/brand/manabi-logo";

export function Brand() {
  return (
    <Link href="/dashboard" className="flex items-center gap-2.5 px-2" aria-label="MANABI, ke dashboard">
      <ManabiMark className="size-8 shrink-0" />
      <span className="flex flex-col leading-tight">
        <span className="text-sm font-bold tracking-[0.08em]">MANABI</span>
        <span className="text-muted-foreground text-[11px]">
          <span lang="ja">学び</span> · Persiapan JLPT N1
        </span>
      </span>
    </Link>
  );
}
