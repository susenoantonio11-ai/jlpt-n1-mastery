import type { Metadata } from "next";
import { KanjiLibrary } from "@/components/library/kanji-library";

export const metadata: Metadata = { title: "Kanji Library" };

export default function Page() {
  return <KanjiLibrary />;
}
