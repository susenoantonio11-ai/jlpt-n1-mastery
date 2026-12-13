// E2E folder bersama + transkrip + library: folder -> upload audio -> transkrip AI (mock) live/catatan ->
// import file soal choukai ke folder yang sama (mode gambar) -> pratinjau potongan gambar -> simpan ->
// soal ada di folder dengan gambar + penjelasan -> Kosakata Library dan Kanji Library.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH || "/opt/node-tools/node_modules/playwright")); }
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const out = process.env.OUT || "./screenshots";
mkdirSync(out, { recursive: true });
const B = process.env.BASE_URL || "http://localhost:3000";
const AUDIO = process.env.AUDIO_FILE || "/tmp/chokai-test.wav";
const stamp = Date.now();
// PNG lembar soal dibuat unik per run (byte tambahan setelah IEND) agar tidak dianggap duplikat
const SHEET = `/tmp/chokai-sheet-${stamp}.png`;
writeFileSync(SHEET, Buffer.concat([readFileSync(process.env.SHEET_FILE || "/tmp/chokai-sheet.png"), Buffer.from(String(stamp))]));

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: "id-ID" });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource|instant navigation/.test(m.text()) && errors.push(m.text()));
const step = (s) => console.log("✓", s);

await page.goto(`${B}/login`);
await page.fill("#email", "demo@example.com");
await page.fill("#password", "DemoPass123!");
await page.click("button[type=submit]");
await page.waitForURL("**/dashboard");

// Menu baru di sidebar
await page.getByRole("link", { name: "Kanji Library" }).first().waitFor();
await page.getByRole("link", { name: "Master Kotoba" }).first().waitFor();
step("menu Kanji Library dan Kosakata Library ada di sidebar");

// 1. Folder + audio + transkrip
await page.goto(`${B}/media`);
await page.waitForSelector("button:has-text('Upload'):not([disabled])");
await page.getByRole("button", { name: "Folder baru" }).click();
await page.fill("#folder-name", `Tes N1 ${stamp}`);
await page.getByRole("dialog").getByRole("button", { name: "Simpan" }).click();
await page.getByRole("button", { name: new RegExp(`^Tes N1 ${stamp} `) }).click();
await page.waitForURL(/folder=/);
const folderId = new URL(page.url()).searchParams.get("folder");
await page.getByTestId("media-file-input").setInputFiles(AUDIO);
await page.waitForSelector("[data-testid=asset-list]");
await page.locator("[data-testid=asset-list] li button").first().click();
await page.waitForSelector("[data-testid=live-transcript]");
await page.getByRole("button", { name: "Transkripsi AI" }).click();
await page.waitForSelector("[data-testid=transcript-segments] li");
await page.waitForSelector("text=Dibuat AI, perlu dicek");
await page.locator("[data-testid=transcript-segments] li button").nth(1).click();
const t = await page.locator("[data-testid=audio-player] audio").evaluate((a) => a.currentTime);
if (!(t >= 0.9)) throw new Error(`klik segmen harus melompat ke detik segmen, sekarang ${t}`);
await page.waitForSelector("[data-testid=transcript-segments] button[aria-current=true]");
step("transkrip live: segmen disorot dan klik segmen melompat");
await page.screenshot({ path: `${out}/p8-01-live-transcript.png`, fullPage: true });
await page.getByRole("button", { name: "Catatan" }).click();
await page.getByRole("button", { name: "Simpan semua ke kartu" }).click();
await page.waitForSelector("text=/kartu baru/");
step("mode catatan + kosakata audio tersimpan ke kartu");
await page.screenshot({ path: `${out}/p8-02-note-mode.png`, fullPage: true });

// 2. Import file soal choukai ke folder yang sama
await page.getByTestId("folder-questions").getByRole("link", { name: /Import file soal ke sini/ }).click();
await page.waitForURL(/\/import\?folder=/);
await page.waitForFunction((id) => document.querySelector("[data-testid=folder-select]")?.value === id, folderId);
await page.setInputFiles("input[type=file]", [SHEET]);
await page.getByRole("button", { name: "Mulai Import" }).click();
await page.waitForSelector("text=Proses dokumen");
await page.getByTestId("vision-mode").check();
await page.getByLabel(/Saya berhak memakai/).check();
await page.getByLabel(/Saya setuju isi dokumen/).check();
await page.getByRole("button", { name: "Mulai", exact: true }).click();
await page.waitForURL(/\/import\/jobs\//);
await page.waitForSelector("text=Menunggu review", { timeout: 30000 });
await page.waitForSelector("[data-testid=figure-preview] img");
const natural = await page.locator("[data-testid=figure-preview] img").evaluate(
  (img) => new Promise((res) => (img.complete ? res(img.naturalWidth) : (img.onload = () => res(img.naturalWidth)))),
);
if (!(natural > 50)) throw new Error("pratinjau potongan gambar soal tidak termuat");
step(`potongan gambar soal tampil (${natural}px) dengan penjelasan AI`);
await page.screenshot({ path: `${out}/p8-03-figure-review.png`, fullPage: true });
const cand = page.locator("div[data-slot=card]").filter({ hasText: "Teks asli" }).first();
await cand.getByRole("button", { name: "Edit" }).click();
await cand.getByPlaceholder(/Isi gambar/).fill("Empat gambar: ruang rapat, lobi, kantin, perpustakaan.");
await cand.getByRole("button", { name: "Simpan perubahan" }).click();
await cand.getByText("ruang rapat").first().waitFor();
await cand.getByRole("button", { name: "Simpan", exact: true }).click();
await page.waitForSelector("text=Disimpan (1)");
step("soal choukai disimpan dari review");

// 3. Folder berisi dokumen + soal, Question Bank terfilter folder
await page.goto(`${B}/media?folder=${folderId}`);
await page.waitForSelector("[data-testid=folder-documents]");
await page.waitForSelector("text=1 soal di Question Bank");
await page.screenshot({ path: `${out}/p8-04-folder.png`, fullPage: true });
await page.getByRole("link", { name: "Buka soal folder ini" }).click();
await page.waitForURL(/folder_id=/);
await page.waitForSelector(`text=📁 Tes N1 ${stamp}`);
step("Media Library menampilkan dokumen dan soal folder, Question Bank terfilter folder");
await page.screenshot({ path: `${out}/p8-05-questions-folder.png`, fullPage: true });
await page.locator("a[href^='/questions/']").filter({ hasText: "1番" }).first().click();
await page.waitForSelector("[data-testid=image-description]");
await page.waitForSelector("text=Ditulis user");
step("detail soal: gambar dan penjelasan gambar tampil");
await page.screenshot({ path: `${out}/p8-06-question-image.png`, fullPage: true });

// 4. Library
await page.goto(`${B}/library/vocabulary?tab=my&view=found`);
await page.waitForSelector("[data-testid=vocab-list] li");
await page.locator("[data-testid=vocab-list] li button").first().click();
await page.getByRole("dialog").getByText(/Muncul di soal/).waitFor();
step("Kosakata Library dan detail kata");
await page.screenshot({ path: `${out}/p8-07-vocab.png`, fullPage: true });
await page.keyboard.press("Escape");
await page.goto(`${B}/library/kanji`);
await page.waitForSelector("[data-testid=kanji-grid] [data-testid=kanji-card]");
await page.locator("[data-testid=kanji-card]").first().click();
await page.waitForSelector("[data-testid=kanji-detail]");
step("Kanji Library: kartu membuka panel detail");
// Kanji di luar soal tetap punya data referensi terbuka; cari lewat bacaan lalu buka halaman catatan
await page.goto(`${B}/library/kanji`);
await page.fill("input[aria-label='Cari kanji']", "ひるがえ");
await page.locator("[data-testid=kanji-card][data-char='翻']").click();
await page.waitForSelector("[data-testid=kanji-detail][data-char='翻']");
await page.goto(`${B}/library/kanji/${encodeURIComponent("翻")}`);
await page.waitForSelector("[data-testid=kanji-info]");
await page.getByText("Jumlah Goresan").waitFor();
await page.getByText("翻訳").first().waitFor();
await page.screenshot({ path: `${out}/p8-08-kanji-ref.png`, fullPage: true });
await page.getByTestId("kanji-explain").first().click();
await page.getByText("Dibuat AI, perlu dicek").first().waitFor();
await page.locator("ruby").first().waitFor();
step("detail kanji: info referensi + penjelasan AI dengan contoh berfurigana");
await page.screenshot({ path: `${out}/p8-09-kanji-detail.png`, fullPage: true });
for (const tab of ["Contoh Kalimat", "Sinonim & Antonim", "Related Kanji", "Tips Belajar"]) {
  await page.getByRole("tab", { name: tab }).click();
}
// demo user bisa sudah menyimpan kanji ini di run sebelumnya
if (await page.getByRole("button", { name: "Simpan ke Bookmark" }).count()) {
  await page.getByRole("button", { name: "Simpan ke Bookmark" }).click();
}
await page.getByText("Tersimpan di kartu").waitFor();
step("tab detail kanji dan simpan ke bookmark");

if (errors.length) { console.error("console errors:", errors); process.exitCode = 1; }
else console.log("Phase 8 e2e OK");
await browser.close();
