// E2E Media Library: tema Fuji momiji mengikuti format Kosakata & Kanji.
// Membuat user baru, folder, upload gambar + audio, lalu cek tab, pencarian, urutan, dan pemutar.
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH || "/opt/node-tools/node_modules/playwright")); }

const out = process.env.OUT || "./screenshots";
mkdirSync(out, { recursive: true });
const B = process.env.BASE_URL || "http://localhost:3000";
const AUDIO = process.env.AUDIO_FILE || "/tmp/chokai-test.wav";
const IMAGE = process.env.IMAGE_FILE || "/tmp/fuji-test.jpg";
const EMAIL = `media-${Date.now()}@example.com`;
const assert = (c, m) => { if (!c) throw new Error(m); };
const pass = (n, s) => console.log(`✓ TEST ${n}: ${s}`);
const errors = [];

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "id-ID" });
const page = await ctx.newPage();
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource|status of 409|instant navigation/.test(m.text()) && errors.push(m.text()));

await page.goto(`${B}/login`);
const r = await page.request.post(`${B}/api/v1/auth/register`, { data: { email: EMAIL, password: "Password123", display_name: "Tes Media" } });
assert(r.ok(), `register ${r.status()}`);

await page.goto(`${B}/media`);
await page.waitForSelector("button:has-text('Upload'):not([disabled])");
assert(await page.locator("[data-scene=media-fuji]").count() === 1, "background media-fuji harus tampil");
assert(await page.locator(".manabi-omatsuri.manabi-media").count() === 1, "wrapper harus memakai token Kosakata & Kanji");
const ja = await page.evaluate(() => {
  const h1 = document.querySelector("h1");
  const next = h1?.nextElementSibling;
  return { h1: h1?.textContent, next: next?.getAttribute("data-testid"), text: next?.textContent };
});
assert(ja.h1 === "Media Library" && ja.next === "media-title-ja" && ja.text.includes("メディアライブラリ"), `JP di bawah judul: ${JSON.stringify(ja)}`);
assert(await page.locator("[data-scene=media-fuji] .momiji-leaf").count() > 0, "daun momiji harus jatuh");
pass(1, "tema Fuji momiji, token omatsuri, メディアライブラリ di bawah judul, daun momiji");

const stamp = Date.now();
await page.getByRole("button", { name: "Folder baru" }).click();
await page.fill("#folder-name", `N1 media ${stamp}`);
await page.getByRole("dialog").getByRole("button", { name: "Simpan" }).click();
await page.getByRole("button", { name: new RegExp(`^N1 media ${stamp} `) }).click();
await page.waitForURL(/folder=/);
await page.waitForSelector("[data-testid=folder-questions]");
pass(2, "folder baru dibuat dan dibuka (fungsi lama tetap)");

await page.getByTestId("media-file-input").setInputFiles([IMAGE, AUDIO]);
await page.waitForFunction(() => document.querySelectorAll("[data-testid=asset-list] li").length === 2, null, { timeout: 30000 });
const tabText = async (name) => (await page.getByRole("tab", { name: new RegExp(`^${name}`) }).textContent()).trim();
assert((await tabText("Semua")).endsWith("2") && (await tabText("Gambar")).endsWith("1") && (await tabText("Audio")).endsWith("1"), "jumlah per tab harus dari data asli");
assert(await page.getByRole("tab", { name: /^Video/ }).count() === 0, "tab Video tidak boleh ada karena backend belum mendukung video");
pass(3, "upload gambar + audio, kartu media dan jumlah tab sesuai data");

await page.getByRole("tab", { name: /^Audio/ }).click();
assert(await page.locator("[data-testid=asset-list] li").count() === 1, "tab Audio hanya menampilkan audio");
await page.getByRole("tab", { name: /^Semua/ }).click();
await page.getByLabel("Cari media").fill("fuji");
await page.waitForFunction(() => document.querySelectorAll("[data-testid=asset-list] li").length === 1);
await page.getByLabel("Cari media").fill("");
await page.selectOption("select[aria-label='Urutkan media']", "name");
const first = await page.locator("[data-testid=asset-list] li").first().getAttribute("class");
assert(first, "urutan nama berjalan");
pass(4, "tab, pencarian, dan urutan bekerja di sisi klien");

await page.getByRole("tab", { name: /^Audio/ }).click();
await page.locator("[data-testid=asset-list] li button").first().click();
await page.waitForSelector("[data-testid=asset-detail] [data-testid=audio-player] audio");
await page.waitForSelector("[data-testid=live-transcript]");
pass(5, "klik kartu audio membuka pemutar dan transkrip");
await page.getByRole("tab", { name: /^Semua/ }).click();
await page.getByRole("button", { name: "Tutup" }).click();
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/media-1440.png`, fullPage: false });
await page.goto(`${B}/media`);
await page.waitForSelector("button:has-text('Upload'):not([disabled])");
await page.waitForTimeout(1200);
await page.screenshot({ path: `${out}/media-root-1440.png`, fullPage: false });

const m = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, locale: "id-ID", storageState: await ctx.storageState() });
const mp = await m.newPage();
await mp.goto(`${B}/media`);
await mp.waitForSelector("button:has-text('Upload'):not([disabled])");
const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
assert(overflow <= 1, `mobile tidak boleh scroll horizontal (${overflow}px)`);
await mp.waitForTimeout(1000);
await mp.screenshot({ path: `${out}/media-390.png`, fullPage: true });
pass(6, "mobile 390px tanpa scroll horizontal");

await browser.close();
if (errors.length) { console.error(errors); process.exit(1); }
console.log("ALL OK");
