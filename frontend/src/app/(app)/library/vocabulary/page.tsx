import type { Metadata } from "next";
import { VocabularyLibrary } from "@/components/library/vocabulary-library";

export const metadata: Metadata = { title: "Kosakata Library" };

export default function Page() {
  return <VocabularyLibrary />;
}
