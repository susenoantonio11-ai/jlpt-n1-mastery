import type { Metadata } from "next";
import { ModulePlaceholder } from "@/components/common/module-placeholder";

export const metadata: Metadata = { title: "Practice Center" };

export default function Page() {
  return (
    <ModulePlaceholder
      title={"Practice Center"}
      description={"Latihan per kategori dengan berbagai mode."}
      phase={5}
      planned={["Mode belajar, ujian, review, acak, bookmark", "Atur jumlah soal, kesulitan, kategori, batas waktu", "Umpan balik sesuai mode"]}
    />
  );
}
