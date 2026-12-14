// Teks tetap yang dikirim backend dalam bahasa Indonesia (atribusi sumber data, nama otomatis).
// Backend tidak diubah: teks yang dikenal dipetakan ke kunci terjemahan, teks lain dibiarkan apa adanya.
import { tNowRaw } from "./runtime";

const ATTRIBUTIONS: [prefix: string, key: string][] = [
  ["Daftar kata dan level JLPT:", "attr.vocabLibrary"],
  ["Data kanji: KANJIDIC2 dan JMdict dari EDRDG (CC BY-SA 4.0), urutan goresan", "attr.kanjiLibrary"],
  ["Data kanji: KANJIDIC2 dan JMdict dari EDRDG (CC BY-SA 4.0). Level JLPT", "attr.kanjiRef"],
  ["Kamus: JMdict dari EDRDG", "attr.vocabRef"],
];

/** Atribusi sumber data dalam bahasa aktif (teks asli bila tidak dikenal). */
export function localizeAttribution(text: string | null | undefined): string {
  if (!text) return "";
  for (const [prefix, key] of ATTRIBUTIONS) if (text.startsWith(prefix)) return tNowRaw(key);
  return text;
}

/** Judul grup otomatis "Kosakata 3" dari backend dalam bahasa aktif. */
export function localizeGroupTitle(title: string): string {
  const m = /^Kosakata (\d+)$/.exec(title);
  return m ? tNowRaw("attr.vocabGroup", { n: m[1] }) : title;
}
