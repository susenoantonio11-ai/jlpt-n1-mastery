// E2E Document Import (tema desa salju momiji): tab, statistik asli, pilih/hapus file sebelum upload,
// tabel riwayat dengan aksi Preview/Download/Hapus, hasil ekstraksi, pengaturan tersimpan.
// Jalankan backend dengan AI_PROVIDER=mock STORAGE_BACKEND=local. Jalankan setelah phase3.mjs agar ada riwayat.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH || "/opt/node-tools/node_modules/playwright")); }
import { mkdirSync, writeFileSync } from "node:fs";
const out = process.env.OUT || "./screenshots";
mkdirSync(out, { recursive: true });
const B = process.env.BASE_URL || "http://localhost:3000";
const stamp = Date.now();
const good = `/tmp/di-ok-${stamp}.txt`;
const bad = `/tmp/di-bad-${stamp}.exe`;
writeFileSync(good, "問題1 テスト\n1. a 2. b 3. c 4. d\n");
writeFileSync(bad, "x");

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 }, locale: "id-ID", deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => !/instant navigation/.test(String(e)) && errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && !/instant navigation/.test(m.text()) && errors.push(m.text()));
const step = (s) => console.log("✓", s);
const assert = (c, m) => { if (!c) throw new Error(m); };

await page.goto(`${B}/login`);
await page.fill("#email", "demo@example.com");
await page.fill("#password", "DemoPass123!");
await page.click("button[type=submit]");
await page.waitForURL("**/dashboard");

await page.goto(`${B}/import`);
await page.getByRole("heading", { name: "Document Import" }).waitFor();
await page.getByText("ドキュメントのインポート").waitFor();
assert(await page.locator('[data-scene="winter-village"]').count() === 1, "background desa salju (gambar bersih)");
// 40/60: area kerja (tab) mulai di sekitar 40% tinggi layar
const tabsTop = await page.getByRole("tablist").evaluate((e) => e.getBoundingClientRect().top / window.innerHeight);
assert(tabsTop > 0.33 && tabsTop < 0.5, `workspace mulai di ${(tabsTop * 100).toFixed(1)}%`);
assert(await page.locator(".manabi-omatsuri.manabi-yuki").count() === 1, "wrapper harus memakai token Kosakata & Kanji");
assert(await page.evaluate(() => document.querySelector("h1")?.nextElementSibling?.getAttribute("data-testid")) === "import-title-ja", "terjemahan Jepang tepat di bawah judul");
for (const t of ["Import Dokumen", "Riwayat Import", "Hasil Ekstraksi", "Pengaturan"]) await page.getByRole("tab", { name: t }).waitFor();
step("header, subjudul Jepang, background, dan 4 tab");

// Statistik = data asli dari /imports/summary
const summary = await page.evaluate(async () => (await fetch("/api/v1/imports/summary")).json());
await page.locator("[data-testid=import-stats] article").first().locator("p.font-bold").waitFor();
const statText = await page.getByTestId("import-stats").innerText();
const nf = new Intl.NumberFormat("id-ID");
for (const v of [summary.total_documents, summary.questions_extracted, summary.vocabulary_added, summary.kanji_added]) {
  assert(statText.includes(nf.format(v)), `statistik ${v} tampil (${statText})`);
}
assert(summary.total_documents > 0, "akun demo punya dokumen dari phase3");
step(`statistik asli: ${summary.total_documents} dokumen, ${summary.questions_extracted} soal`);

for (const s of ["Dari Perangkat (Upload File)", "Dari Media Library", "Dari Question Bank", "Pindai Gambar (OCR)"]) await page.getByText(s).waitFor();
for (const f of ["Ekstrak soal latihan/ujian", "Ambil kosakata & arti", "Deteksi kanji & bacaan", "Identifikasi grammar", "Simpan ke library terkait"]) await page.getByText(f, { exact: true }).first().waitFor();
step("sumber import dan fitur ekstraksi");

// Pilih file: format salah ditandai, file bisa dihapus sebelum upload
await page.setInputFiles("input[type=file]", [good, bad]);
await page.getByText("2 file dipilih").waitFor();
await page.getByText("Format tidak didukung").waitFor();
await page.getByRole("button", { name: `Hapus di-bad-${stamp}.exe dari daftar` }).click();
await page.getByText("1 file dipilih").waitFor();
await page.getByRole("button", { name: `Hapus di-ok-${stamp}.txt dari daftar` }).click();
assert(await page.getByText("file dipilih").count() === 0, "daftar kosong setelah dihapus");
assert(await page.getByRole("button", { name: "Mulai Import" }).isDisabled(), "Mulai Import nonaktif tanpa file");
step("validasi format + hapus file sebelum diproses");

// Riwayat terbaru maksimal 5 baris dengan aksi
const rows = page.getByTestId("doc-row");
const n = await rows.count();
assert(n > 0 && n <= 5, `riwayat terbaru 1-5 baris, dapat ${n}`);
const first = rows.first();
const prev = await first.getByRole("link", { name: /^Preview / }).getAttribute("href");
const dl = await first.getByRole("link", { name: /^Download / }).getAttribute("href");
assert(dl === `${prev}?download=true`, "link download memakai ?download=true");
const head = await page.evaluate(async (u) => (await fetch(u)).headers.get("content-disposition"), dl);
assert(head && head.startsWith("attachment"), `download = attachment (${head})`);
await first.getByRole("button", { name: /^Hapus / }).waitFor();
await page.screenshot({ path: `${out}/di-01-import-1440.png`, fullPage: true });
step("riwayat terbaru: preview, download (attachment), hapus");

await page.getByRole("button", { name: /Lihat Semua/ }).click();
await page.waitForURL(/tab=history/);
await page.getByRole("heading", { name: "Riwayat Import" }).waitFor();
assert(await rows.count() >= n, "riwayat lengkap");
await rows.first().getByRole("combobox").waitFor();
await page.screenshot({ path: `${out}/di-02-history.png`, fullPage: true });
step("Lihat Semua membuka riwayat lengkap dengan pindah folder");

await page.getByRole("tab", { name: "Hasil Ekstraksi" }).click();
await page.waitForURL(/tab=results/);
await page.getByTestId("result-card").first().waitFor();
await page.screenshot({ path: `${out}/di-03-results.png`, fullPage: true });
step("hasil ekstraksi per dokumen");

await page.getByRole("tab", { name: "Pengaturan" }).click();
await page.waitForURL(/tab=settings/);
const sw = page.getByRole("switch", { name: "Ekstrak soal latihan/ujian" });
assert((await sw.getAttribute("aria-checked")) === "true", "default ekstrak soal aktif");
await sw.click();
await page.reload();
await page.getByRole("switch", { name: "Ekstrak soal latihan/ujian" }).waitFor();
await page.waitForFunction(() => document.querySelector('[role=switch][aria-label="Ekstrak soal latihan/ujian"]')?.getAttribute("aria-checked") === "false");
await page.getByRole("switch", { name: "Ekstrak soal latihan/ujian" }).click();
await page.screenshot({ path: `${out}/di-04-settings.png`, fullPage: true });
step("pengaturan tersimpan di browser setelah reload");

// Mobile
const m = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "id-ID", deviceScaleFactor: 1, storageState: await ctx.storageState() });
const mp = await m.newPage();
mp.on("pageerror", (e) => !/instant navigation/.test(String(e)) && errors.push(String(e)));
await mp.goto(`${B}/import`);
await mp.getByRole("heading", { name: "Document Import" }).waitFor();
await mp.locator("[data-testid=import-stats] article").first().locator("p.font-bold").waitFor();
const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
assert(overflow <= 1, `tidak ada scroll horizontal halaman di HP (${overflow}px)`);
await mp.screenshot({ path: `${out}/di-05-mobile-390.png`, fullPage: true });
step("tampilan HP 390px tanpa scroll horizontal");

// Pemilih bahasa id/en/ja
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(`${B}/import`);
await page.getByRole("tab", { name: "Import Dokumen" }).waitFor();
await page.selectOption("#login-language", "en");
await page.getByRole("tab", { name: "Import History" }).waitFor();
await page.getByRole("button", { name: "Start Import" }).waitFor();
await page.selectOption("#login-language", "ja");
await page.getByRole("tab", { name: "インポート履歴" }).waitFor();
await page.selectOption("#login-language", "id");
await page.getByRole("tab", { name: "Riwayat Import" }).waitFor();
step("pemilih bahasa id/en/ja");

if (errors.length) { console.error("console errors:", errors); process.exitCode = 1; }
await browser.close();
console.log("Document Import e2e OK");
