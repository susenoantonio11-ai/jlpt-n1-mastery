import type { Metadata } from "next";
import { ModulePlaceholder } from "@/components/common/module-placeholder";

export const metadata: Metadata = { title: "Document Import" };

export default function Page() {
  return (
    <ModulePlaceholder
      title={"Document Import"}
      description={"Upload dokumen soal lalu ekstrak menjadi soal terstruktur."}
      phase={3}
      planned={["Upload PDF, DOCX, PPTX, TXT, JPG, PNG (drag and drop, multi-file)", "Ekstraksi teks dan OCR Jepang dengan nomor halaman", "Deteksi dan strukturisasi soal oleh AI dengan skema JSON tervalidasi", "Layar verifikasi manusia dengan indikator confidence sebelum disimpan", "Kunci jawaban yang tidak ada di sumber ditandai 'AI Suggested, perlu verifikasi'"]}
    />
  );
}
