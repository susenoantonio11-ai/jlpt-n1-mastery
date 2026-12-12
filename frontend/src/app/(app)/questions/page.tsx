import type { Metadata } from "next";
import { ModulePlaceholder } from "@/components/common/module-placeholder";

export const metadata: Metadata = { title: "Question Bank" };

export default function Page() {
  return (
    <ModulePlaceholder
      title={"Question Bank"}
      description={"Bank soal terpusat untuk 5 kategori JLPT N1."}
      phase={2}
      planned={["CRUD soal, duplikasi, riwayat revisi", "Pencarian teks Jepang, filter kategori/grammar/kesulitan/sumber", "Bookmark, catatan pribadi, tag", "Manual Question Builder dengan tombol AI Assistant (Phase 4)"]}
    />
  );
}
