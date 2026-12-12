import type { Metadata } from "next";
import { GrammarLibrary } from "@/components/grammar/grammar-library";

export const metadata: Metadata = { title: "Grammar Library" };

export default function Page() {
  return <GrammarLibrary />;
}
