import Link from "next/link";
import { ManabiMark } from "@/components/brand/manabi-logo";

export function Brand() {
  return (
    <Link href="/dashboard" className="flex items-center gap-3 px-2" aria-label="MANABI 学び, ke dashboard">
      <ManabiMark className="size-10 shrink-0" />
      <span className="flex flex-col leading-none">
        <span className="text-lg font-extrabold tracking-[0.04em] text-[#25334A] dark:text-[#F4EDF2]">MANABI</span>
        <span lang="ja" className="font-serif-jp mt-1 text-[13px] leading-none font-bold text-[#C62835] dark:text-[#F08A98]">
          学び
        </span>
      </span>
    </Link>
  );
}
