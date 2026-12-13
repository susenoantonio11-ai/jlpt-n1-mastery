// E2E Practice Center tema Gion: data asli, handler lama, lebar panel bawah = panel Mode Latihan.
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH || "/opt/node-tools/node_modules/playwright")); }
const out = process.env.OUT || "./screenshots";
mkdirSync(out, { recursive: true });
const B = process.env.BASE_URL || "http://localhost:3000";
const assert = (c, m) => { if (!c) throw new Error(m); };
const pass = (n, s) => console.log(`✓ TEST ${n}: ${s}`);
const errors = [];
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "id-ID" });
const page = await ctx.newPage();
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
await page.goto(`${B}/login`);
assert((await page.request.post(`${B}/api/v1/auth/login`, { data: { email: "demo@example.com", password: "DemoPass123!" } })).ok(), "login");

await page.goto(`${B}/practice`);
await page.waitForSelector("text=Ringkasan Bank Soal");
await page.waitForSelector("[data-testid=session-history] li");
const avail = await (await page.request.get(`${B}/api/v1/practice/availability?include_unverified_keys=false`)).json();
const stats = await page.locator("section[aria-label='Statistik latihan']").innerText();
assert(stats.includes(avail.total.toLocaleString("id-ID")), "total soal dari API");
assert(await page.locator("[data-scene=gion]").count() === 1, "tema gion");
pass(1, `statistik dari API (total ${avail.total}), tema gion`);

const box = async (sel) => page.locator(sel).boundingBox();
const main = await box("section[aria-labelledby=mode-title]");
const hist = await box("section[aria-labelledby=history-title]");
assert(Math.abs(main.x + main.width - (hist.x + hist.width)) <= 1, `riwayat ${hist.x + hist.width} vs panel ${main.x + main.width}`);
pass(2, `tepi kanan Riwayat Latihan = panel Mode Latihan (${Math.round(main.x + main.width)}px)`);

await page.getByRole("radio", { name: /Ujian/ }).click();
await page.waitForSelector("#timer");
await page.getByRole("radio", { name: /Belajar/ }).click();
await page.locator("[aria-label='Kategori soal'] button").first().click();
assert(await page.locator("[aria-label='Kategori soal'] button[aria-pressed=true]").count() === 1, "kategori toggle");
await page.getByRole("button", { name: "Kesulitan 3" }).click();
assert(await page.locator("#level").isDisabled(), "level ditandai belum tersedia");
assert(await page.locator("#ai-pick").isDisabled(), "rekomendasi AI ditandai belum tersedia");
pass(3, "mode, kategori, kesulitan pakai state lama; level & rekomendasi AI ditandai belum tersedia");
await page.locator("[aria-label='Kategori soal'] button").first().click();
await page.getByRole("button", { name: "Kesulitan 3" }).click();
await page.screenshot({ path: `${out}/practice-1440.png`, fullPage: true });

for (const [w, h] of [[1024, 800], [390, 844]]) {
  await page.setViewportSize({ width: w, height: h });
  await page.goto(`${B}/practice`);
  await page.waitForSelector("[data-testid=session-history] li");
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert(over <= 0, `overflow ${over}px di ${w}`);
  const m = await box("section[aria-labelledby=mode-title]"), r = await box("section[aria-labelledby=history-title]");
  assert(Math.abs(m.x + m.width - (r.x + r.width)) <= 1, `lebar riwayat di ${w}`);
  await page.screenshot({ path: `${out}/practice-${w}.png`, fullPage: true });
}
pass(4, "1024 dan 390 tanpa overflow, lebar riwayat tetap sejajar");

await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(`${B}/practice`);
await page.fill("#count", "2");
await page.getByRole("button", { name: /Mulai latihan/i }).click();
await page.waitForURL(/\/practice\/session\//);
pass(5, "Mulai latihan membuat sesi lewat POST /practice/sessions");

const rctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", storageState: await ctx.storageState() });
const rp = await rctx.newPage();
await rp.goto(`${B}/practice`);
await rp.waitForSelector("text=Ringkasan Bank Soal");
const anim = await rp.evaluate(() => [...document.querySelectorAll("[data-scene] *")].filter((e) => getComputedStyle(e).animationName !== "none" && getComputedStyle(e).display !== "none").length);
assert(anim === 0, `reduced motion ${anim}`);
pass(6, "reduced motion: 0 animasi");
assert(errors.length === 0, `console errors: ${errors.join(" | ")}`);
console.log("ALL OK");
await browser.close();
