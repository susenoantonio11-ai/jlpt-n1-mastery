import type { Metadata } from "next";
import { ModulePlaceholder } from "@/components/common/module-placeholder";

export const metadata: Metadata = { title: "Analytics" };

export default function Page() {
  return (
    <ModulePlaceholder
      title={"Analytics"}
      description={"Analitik performa belajar berbasis data jawaban."}
      phase={6}
      planned={["Grafik mingguan, bulanan, akurasi per kategori", "Penguasaan grammar, kosakata dan kanji lemah", "Rekomendasi hanya bila didukung data performa"]}
    />
  );
}
