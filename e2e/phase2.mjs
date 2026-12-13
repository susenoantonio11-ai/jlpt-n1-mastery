// E2E Phase 2: Question Bank (login demo, cari, filter, buat, edit, bookmark, catatan, duplikat, hapus)
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH || "/opt/node-tools/node_modules/playwright")); }
import { mkdirSync } from "node:fs";
const out = process.env.OUT || "./screenshots";
mkdirSync(out, { recursive: true });
const B = process.env.BASE_URL || "http://localhost:3000";
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: "id-ID" });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const step = (s) => console.log("✓", s);

await page.goto(`${B}/login`);
await page.fill("#email", "demo@example.com");
await page.fill("#password", "DemoPass123!");
await page.click("button[type=submit]");
await page.waitForURL("**/dashboard");

await page.goto(`${B}/questions?view=all`);
await page.waitForSelector("text=/\\d+ soal/");
step("list: " + (await page.locator("text=/\\d+ soal/").first().textContent()));
await page.screenshot({ path: `${out}/p2-01-list.png`, fullPage: true });

await page.fill("input[aria-label='Cari soal']", "貫");
await page.waitForSelector("text=1 soal");
step("search 貫 -> 1 soal");
await page.fill("input[aria-label='Cari soal']", "");
await page.click("button:has-text('文法')");
await page.waitForURL(/category=grammar/);
await page.waitForTimeout(500);
step("filter grammar: " + (await page.locator("text=/\\d+ soal/").first().textContent()));

// Buat soal
await page.goto(`${B}/questions/new`);
await page.click("button[type=submit]");
await page.waitForSelector("text=Teks soal wajib diisi");
step("validasi form kosong");
await page.selectOption("#qtype", "fill_blank");
await page.fill("#stem", "子どもの頃から憧れていた仕事に就いた（　　）、毎日が楽しいわけではない。");
const opts = ["とはいえ", "からには", "ばかりか", "どころか"];
for (let i = 0; i < 4; i++) await page.fill(`input[aria-label='Pilihan ${i + 1}']`, opts[i]);
await page.click("button[aria-label='Tandai pilihan 1 sebagai jawaban benar']");
await page.fill("#translation", "Meskipun sudah mendapat pekerjaan impian sejak kecil, tidak berarti setiap hari menyenangkan.");
await page.fill("#explanation", "とはいえ: mengakui fakta lalu menyatakan kenyataan yang berbeda dari dugaan.");
await page.fill("#tags", "uji-e2e");
await page.keyboard.press("Enter");
await page.screenshot({ path: `${out}/p2-02-builder.png`, fullPage: true });
await page.click("button[type=submit]");
await page.waitForURL(/\/questions\/[0-9a-f-]{36}$/);
await page.waitForSelector("text=Tampilkan jawaban");
step("soal dibuat: " + page.url());
await page.click("text=Tampilkan jawaban");
await page.waitForSelector("[aria-label='Jawaban benar']");
await page.click("button:has-text('Bookmark')");
await page.waitForSelector("text=Di-bookmark");
step("bookmark");
await page.click("button[role=tab]:has-text('Catatan')");
await page.fill("textarea[placeholder^='Mis. pola']", "Bandingkan dengan ～ものの");
await page.click("text=Simpan catatan");
await page.waitForSelector("text=Bandingkan dengan");
step("catatan");
await page.screenshot({ path: `${out}/p2-03-detail.png`, fullPage: true });

// Edit
await page.click("a:has-text('Edit')");
await page.waitForSelector("#stem");
await page.fill("#change", "uji edit");
await page.fill("input[aria-label='Pilihan 4']", "どころではない");
await page.click("button[type=submit]");
await page.waitForSelector("text=Perubahan disimpan");
await page.click("button[role=tab]:has-text('Riwayat')");
await page.waitForSelector("text=Revisi 2");
step("edit + riwayat revisi");

// Duplikat lalu hapus duplikat
await page.click("button:has-text('Duplikat')");
await page.waitForSelector("text=Duplikat dibuat");
await page.click("button:has-text('Hapus')");
await page.click("[role=dialog] button:has-text('Hapus')");
await page.waitForURL(`${B}/questions`);
step("duplikat + hapus");

await page.goto(`${B}/questions?bookmarked=true`);
await page.waitForSelector("text=/\\d+ soal/");
step("filter bookmark: " + (await page.locator("text=/\\d+ soal/").first().textContent()));

// Soal sistem read only
await page.goto(`${B}/questions?ownership=system`);
await page.waitForSelector("text=/\\d+ soal/");
await page.locator("ul a").first().click();
await page.waitForSelector("text=Tampilkan jawaban");
step("soal sistem tanpa tombol edit: " + ((await page.locator("a:has-text('Edit')").count()) === 0));

// Mobile
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(`${B}/questions?view=all`);
await page.waitForSelector("text=/\\d+ soal/");
await page.screenshot({ path: `${out}/p2-04-mobile.png`, fullPage: true });

console.log("console/page errors:", errors.length ? errors : "none");
await browser.close();
