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

const FIXED_TITLES: Record<string, string> = {
  "Latihan kanji 漢字": "srv.t.kanji",
  "Latihan kosakata 語彙": "srv.t.vocabulary",
  "Latihan tata bahasa 文法": "srv.t.grammar",
  "Latihan membaca 読解": "srv.t.reading",
  "Latihan mendengar 聴解": "srv.t.listening",
  "Review SRS (soal jatuh tempo)": "srv.t.srs",
  "Mock exam penuh": "srv.t.mockFull",
  "Mock exam mini": "srv.t.mockMini",
  "Latihan belajar": "srv.t.learning",
  "Latihan mode ujian": "srv.t.exam",
  "Review soal lemah": "srv.t.review",
  "Latihan acak": "srv.t.random",
  "Latihan bookmark": "srv.t.bookmark",
};

/** Judul sesi rencana belajar dan latihan yang dibuat backend dalam bahasa Indonesia. */
export function localizeTitle(title: string): string {
  const rec = title.endsWith(" (rekomendasi)");
  const base = rec ? title.slice(0, -" (rekomendasi)".length) : title;
  const key = FIXED_TITLES[base];
  if (!key) return title;
  return rec ? `${tNowRaw(key)} ${tNowRaw("srv.t.recommended")}` : tNowRaw(key);
}

/** Alasan rekomendasi dan bukti insight dari backend (pola tetap) dalam bahasa aktif. */
export function localizeReason(text: string): string {
  let m = /^Akurasi (.+) kamu (\d+)% dari (\d+) percobaan$/.exec(text);
  if (m) return tNowRaw("srv.r.patternAcc", { p: m[1], pct: m[2], n: m[3] });
  m = /^Akurasi (\d+)% dari (\d+) jawaban, sedangkan (\S+) (\d+)%\.$/.exec(text);
  if (m) return tNowRaw("srv.r.catGap", { pct: m[1], n: m[2], best: m[3], bestPct: m[4] });
  m = /^7 hari terakhir (\d+)\/(\d+), 7 hari sebelumnya (\d+)\/(\d+)\.$/.exec(text);
  if (m) return tNowRaw("srv.r.trend", { c1: m[1], a1: m[2], c0: m[3], a0: m[4] });
  if (text === "Menunda review SM-2 membuat interval berikutnya kurang efektif.") return tNowRaw("srv.r.srsDelay");
  const parts = text.split("; ").map((s) => /^(.+) (\d+)% dari (\d+) percobaan$/.exec(s));
  if (parts.every(Boolean)) return parts.map((p) => tNowRaw("srv.r.patternShort", { p: p![1], pct: p![2], n: p![3] })).join("; ");
  return text;
}
