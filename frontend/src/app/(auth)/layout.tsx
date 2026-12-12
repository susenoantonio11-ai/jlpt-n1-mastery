import { ThemeToggle } from "@/components/common/theme-toggle";

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="grid min-h-svh lg:grid-cols-[1fr_minmax(0,560px)]">
      <section className="bg-primary text-primary-foreground relative hidden flex-col justify-between p-10 lg:flex">
        <div className="flex items-center gap-2.5">
          <span className="bg-primary-foreground text-primary grid size-9 place-items-center rounded-lg text-sm font-bold">N1</span>
          <span className="font-semibold">JLPT N1 Mastery</span>
        </div>
        <div className="max-w-md">
          <p className="jp text-3xl leading-relaxed font-medium" lang="ja">
            継続は力なり
          </p>
          <p className="mt-2 text-sm opacity-80">
            <span className="jp" lang="ja">けいぞくはちからなり</span>: konsistensi adalah kekuatan.
          </p>
          <ul className="mt-8 space-y-2 text-sm opacity-90">
            <li>Upload dokumen soal, ubah jadi bank soal terstruktur.</li>
            <li>Penjelasan grammar, kosakata, dan strategi per soal.</li>
            <li>Latihan, mock exam, dan analitik kelemahan.</li>
          </ul>
        </div>
        <p className="text-xs opacity-70">Skor latihan di aplikasi ini adalah estimasi, bukan skor resmi JLPT.</p>
      </section>
      <section className="relative flex items-center justify-center p-6">
        <div className="absolute top-4 right-4">
          <ThemeToggle />
        </div>
        <div className="w-full max-w-sm">{children}</div>
      </section>
    </div>
  );
}
