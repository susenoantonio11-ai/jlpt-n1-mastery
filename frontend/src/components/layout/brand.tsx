import Link from "next/link";

export function Brand() {
  return (
    <Link href="/dashboard" className="flex items-center gap-2.5 px-2">
      <span className="bg-primary text-primary-foreground grid size-8 place-items-center rounded-lg text-xs font-bold tracking-tight">
        N1
      </span>
      <span className="flex flex-col leading-tight">
        <span className="text-sm font-semibold tracking-tight">JLPT N1 Mastery</span>
        <span className="text-muted-foreground text-[11px]">Persiapan ujian N1</span>
      </span>
    </Link>
  );
}
