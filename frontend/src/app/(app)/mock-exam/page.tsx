import type { Metadata } from "next";
import { ModulePlaceholder } from "@/components/common/module-placeholder";

export const metadata: Metadata = { title: "Mock Examination" };

export default function Page() {
  return (
    <ModulePlaceholder
      title={"Mock Examination"}
      description={"Simulasi ujian JLPT N1 dengan timer."}
      phase={5}
      planned={["Timer, navigasi soal, tandai untuk review, lembar jawaban", "Submit otomatis saat waktu habis", "Analisis per kategori. Skor adalah estimasi latihan, bukan skor resmi JLPT"]}
    />
  );
}
