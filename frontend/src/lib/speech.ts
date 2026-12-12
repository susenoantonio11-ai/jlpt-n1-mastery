import { toast } from "sonner";

/** Ucapkan teks Jepang dengan Text-to-Speech browser (tanpa server, tanpa biaya). */
export function speakJa(text: string) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    toast.error("Browser ini tidak mendukung suara (Text-to-Speech).");
    return;
  }
  const synth = window.speechSynthesis;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "ja-JP";
  const voice = synth.getVoices().find((v) => v.lang.toLowerCase().startsWith("ja"));
  if (voice) u.voice = voice;
  else toast.message("Suara bahasa Jepang belum terpasang di perangkat ini, hasil pelafalan bisa kurang tepat.");
  synth.cancel();
  synth.speak(u);
}
