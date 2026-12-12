import type { Metadata } from "next";
import { ModulePlaceholder } from "@/components/common/module-placeholder";

export const metadata: Metadata = { title: "AI Tutor" };

export default function Page() {
  return (
    <ModulePlaceholder
      title={"AI Tutor"}
      description={"Tanya jawab grammar dan soal dengan konteks soal yang sedang dibuka."}
      phase={4}
      planned={["Quick action: jelaskan grammar, analisis kalimat, bandingkan pola", "Membuat contoh kalimat dan soal latihan serupa", "Riwayat percakapan tersimpan per user"]}
    />
  );
}
