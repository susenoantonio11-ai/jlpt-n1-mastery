import type { Metadata } from "next";
import { ModulePlaceholder } from "@/components/common/module-placeholder";

export const metadata: Metadata = { title: "Grammar Library" };

export default function Page() {
  return (
    <ModulePlaceholder
      title={"Grammar Library"}
      description={"Basis data pola grammar JLPT N1."}
      phase={4}
      planned={["Detail pola: arti, rumus, nuansa, kesalahan umum, contoh", "Tabel perbandingan pola yang mirip", "Peta relasi pola yang sering tertukar"]}
    />
  );
}
