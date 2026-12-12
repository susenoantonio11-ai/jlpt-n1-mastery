// E2E alur belajar dari soal + choukai: pembahasan AI v2 (pola kalimat, key point, kanji), simpan ke
// Kosakata & Kanji, flashcard, Media Library (folder, upload audio, pemutar), import soal choukai, latihan listening.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH || "/opt/node-tools/node_modules/playwright")); }
import { mkdirSync } from "node:fs";
const out = process.env.OUT || "./screenshots";
mkdirSync(out, { recursive: true });
const B = process.env.BASE_URL || "http://localhost:3000";
const AUDIO = process.env.AUDIO_FILE || "/tmp/chokai-test.wav";
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: "id-ID" });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
const step = (s) => console.log("✓", s);
const stamp = Date.now();

await page.goto(`${B}/login`);
await page.fill("#email", "demo@example.com");
await page.fill("#password", "DemoPass123!");
await page.click("button[type=submit]");
await page.waitForURL("**/dashboard");

// 1. Soal bunpou -> Jelaskan dengan AI -> pola kalimat + key point -> simpan kosakata/kanji
const created = await page.request.post(`${B}/api/v1/questions`, {
  data: {
    category: "grammar", stem_ja: `社長の鶴の一声で計画が覆された。(${stamp})`,
    options: [{ text_ja: "にもかかわらず" }, { text_ja: "ものの" }, { text_ja: "からには" }, { text_ja: "どころか" }],
    correct_position: 2, difficulty: 4,
  },
});
const q = await created.json();
await page.goto(`${B}/questions/${q.id}`);
await page.getByRole("button", { name: "Jelaskan dengan AI" }).click();
await page.waitForSelector("[data-testid=sentence-pattern]");
await page.waitForSelector("[data-testid=key-points]");
step("pola kalimat dan key point bunpou tampil");
await page.screenshot({ path: `${out}/p7-01-pattern.png`, fullPage: true });
await page.getByTestId("save-all-cards").click();
await page.waitForSelector("text=Semua tersimpan");
step("kosakata dan kanji tersimpan dari pembahasan");

// 2. Menu Kosakata & Kanji + flashcard (kartu unik agar antrean review selalu berisi saat e2e diulang)
await page.request.post(`${B}/api/v1/cards`, { data: { kind: "vocabulary", term: `試験${stamp}`, reading: "しけん", meaning_id: "ujian" } });
await page.goto(`${B}/cards`);
await page.waitForSelector("[data-testid=card-list]");
await page.waitForSelector("text=Dari AI, perlu dicek");
await page.screenshot({ path: `${out}/p7-02-cards.png`, fullPage: true });
await page.getByTestId("start-review").click();
await page.getByTestId("flip").click();
await page.getByRole("button", { name: /3\. Ingat/ }).click();
step("flashcard: balik kartu dan nilai Ingat");
await page.getByRole("button", { name: "Kembali ke daftar" }).click();

// 3. Media Library: folder + upload audio + putar
await page.goto(`${B}/media`);
await page.waitForSelector("button:has-text('Upload'):not([disabled])");
await page.getByRole("button", { name: "Folder baru" }).click();
await page.fill("#folder-name", `N1 uji ${stamp}`);
await page.getByRole("dialog").getByRole("button", { name: "Simpan" }).click();
await page.getByRole("button", { name: new RegExp(`^N1 uji ${stamp} `) }).click();
await page.waitForURL(/folder=/);
const folderUrl = page.url();
await page.getByTestId("media-file-input").setInputFiles(AUDIO);
await page.waitForSelector("[data-testid=asset-list]");
await page.locator("[data-testid=asset-list] li button").first().click();
await page.waitForSelector("[data-testid=audio-player] audio");
const playable = await page.locator("[data-testid=audio-player] audio").evaluate(
  (a) => new Promise((res) => { if (a.readyState >= 1) return res(a.duration); a.onloadedmetadata = () => res(a.duration); a.onerror = () => res(-1); }),
);
if (!(playable > 1)) throw new Error(`audio tidak bisa dimuat, durasi ${playable}`);
step(`audio terupload ke folder dan bisa diputar (${playable.toFixed(1)} dtk)`);
await page.screenshot({ path: `${out}/p7-03-media.png`, fullPage: true });

// 4. Import soal choukai dari folder itu
const folderId = new URL(folderUrl).searchParams.get("folder");
await page.goto(`${B}/media/chokai?folder=${folderId}`);
await page.waitForSelector("button:has-text('Upload audio'):not([disabled])");
await page.getByTestId("chokai-file-input").setInputFiles(AUDIO);
await page.waitForSelector("[data-testid=chokai-draft]");
await page.getByRole("button", { name: "Tandai pilihan 2 benar" }).click();
await page.screenshot({ path: `${out}/p7-04-chokai.png`, fullPage: true });
await page.getByRole("button", { name: "Simpan ke Question Bank" }).click();
await page.waitForSelector("text=Tersimpan");
step("soal choukai tersimpan dengan audio");

// 5. Latihan listening memutar audio
await page.goto(`${B}/practice?category=listening`);
const start = page.getByRole("button", { name: /Mulai/ }).first();
await start.click();
await page.waitForURL("**/practice/session/**");
await page.waitForSelector("[data-testid=audio-player] audio");
step("latihan listening menampilkan pemutar audio");
await page.screenshot({ path: `${out}/p7-05-practice-listening.png`, fullPage: true });

await browser.close();
if (errors.length) {
  console.error("Console errors:\n" + errors.join("\n"));
  process.exit(1);
}
console.log("Phase 7 e2e OK");
