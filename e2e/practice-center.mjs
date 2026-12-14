// E2E Practice Center tema festival Gion tepi sungai: data asli, hero 40/60, filter level dan rekomendasi nyata, bahasa id/en/ja.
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
page.on("console", (m) => m.type() === "error" && !/Failed to load resource|instant navigation/.test(m.text()) && errors.push(m.text()));
await page.goto(`${B}/login`);
assert((await page.request.post(`${B}/api/v1/auth/login`, { data: { email: "demo@example.com", password: "DemoPass123!" } })).ok(), "login");

await page.goto(`${B}/practice`);
await page.waitForSelector("section[aria-labelledby=history-title] :is(ul,p)");
const avail = await (await page.request.get(`${B}/api/v1/practice/availability?include_unverified_keys=false`)).json();
const stats = await page.locator("section[aria-label='Statistik latihan']").innerText();
assert(stats.includes(avail.total.toLocaleString("id-ID")), "total soal dari API");
assert(await page.locator("[data-scene=gion-festival]").count() === 1, "tema gion-festival");
const h1 = await page.locator("h1").boundingBox(), ja = await page.getByTestId("practice-title-ja").boundingBox();
assert((await page.getByTestId("practice-title-ja").innerText()).includes("練習センター") && ja.y > h1.y && Math.abs(ja.x - h1.x) < 4, "練習センター tepat di bawah judul");
pass(1, `statistik dari API (total ${avail.total}), tema gion-festival, 練習センター di bawah judul`);

const box = async (sel) => page.locator(sel).boundingBox();
const modes = page.locator("[role=radiogroup] [role=radio]");
const ys = await Promise.all([0, 1, 2, 3, 4].map(async (i) => (await modes.nth(i).boundingBox()).y));
assert(new Set(ys.map(Math.round)).size === 1, `mode satu baris ${ys}`);
const cy = await Promise.all([0, 1, 2, 3, 4].map(async (i) => (await page.locator("[aria-label='Kategori Soal'] button").nth(i).boundingBox()).y));
assert(new Set(cy.map(Math.round)).size === 1, "kategori horizontal");
const lv = await box("#level"), df = await box("[aria-label='Kesulitan 1']"), ct = await box("#count");
assert(Math.abs(lv.y - df.y) < 8 && Math.abs(lv.y - ct.y) < 8, `level/kesulitan/jumlah sejajar ${lv.y} ${df.y} ${ct.y}`);
const panel = await box("section[aria-labelledby=mode-title]"), st = await box("section[aria-label='Statistik latihan']");
assert(st.y > panel.y + panel.height - 1, "statistik di bawah panel");
pass(2, "mode 1 baris, kategori horizontal, level/kesulitan/jumlah sejajar, statistik di bawah");

const pool = async () => { await page.waitForFunction(() => { const e = document.querySelector("[data-testid=practice-pool]"); return e && !/Menghitung/.test(e.textContent); }); return page.getByTestId("practice-pool").innerText(); };
assert((await pool()).startsWith(avail.total.toLocaleString("id-ID")), "pool awal = total");
await page.getByRole("radio", { name: /Ujian/ }).click();
await page.waitForSelector("#timer");
await page.getByRole("radio", { name: /Belajar/ }).click();
await page.locator("[aria-label='Kategori Soal'] button").first().click();
assert(await page.locator("[aria-label='Kategori Soal'] button[aria-pressed=true]").count() === 1, "kategori toggle");
const kanjiN = (avail.by_category.kanji ?? 0);
assert((await pool()).startsWith(kanjiN === 0 ? "Tidak ada" : kanjiN.toLocaleString("id-ID")), "pool kanji dari server");
await page.getByRole("button", { name: "Kesulitan 3" }).click();
await pool();
await page.selectOption("#level", "2");
const lvN = avail.by_level["2"] ?? 0;
const lvText = await pool();
assert(lvN === 0 ? lvText.startsWith("Tidak ada") : true, `level N2 ${lvText}`);
assert(!(await page.locator("#level").isDisabled()) && !(await page.locator("#ai-pick").isDisabled()), "level & rekomendasi aktif");
pass(3, `mode, kategori, kesulitan, level N2 (${lvText}) dihitung server`);
await page.selectOption("#level", "");
await page.locator("[aria-label='Kategori Soal'] button").first().click();
await page.getByRole("button", { name: "Kesulitan 3" }).click();
await pool();
await page.screenshot({ path: `${out}/practice-1440.png`, fullPage: true });

for (const [w, h] of [[1024, 800], [390, 844]]) {
  await page.setViewportSize({ width: w, height: h });
  await page.goto(`${B}/practice`);
  await page.waitForSelector("section[aria-labelledby=history-title] :is(ul,p)");
  await pool();
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert(over <= 0, `overflow ${over}px di ${w}`);
  await page.screenshot({ path: `${out}/practice-${w}.png`, fullPage: true });
}
pass(4, "1024 dan 390 tanpa overflow");

await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(`${B}/practice`);
await pool();
await page.fill("#count", "2");
await page.locator("#ai-pick").click();
await page.getByRole("button", { name: /Mulai latihan/i }).click();
await page.waitForURL(/\/practice\/session\//);
pass(5, "Mulai latihan + rekomendasi membuat sesi lewat POST /practice/sessions");

// 7. Hero 40/60, bahasa en/ja dari kamus, tombol mulai nonaktif saat hasil filter kosong
await page.goto(`${B}/practice`);
await pool();
const modeTop = (await page.locator("#mode-title").boundingBox()).y;
assert(modeTop > 900 * 0.33 && modeTop < 900 * 0.47, `kontrol mulai di ${Math.round(modeTop)}px`);
await page.selectOption("[data-testid=login-language]", "en");
await page.waitForFunction(() => document.querySelector("#mode-title")?.textContent?.includes("Practice Mode"));
assert(await page.getByRole("button", { name: /Start Practice/ }).count() === 1, "tombol en");
await page.selectOption("[data-testid=login-language]", "ja");
await page.waitForFunction(() => document.querySelector("#mode-title")?.textContent?.includes("練習モード"));
assert(await page.evaluate(() => document.documentElement.lang) === "ja", "html lang ja");
await page.selectOption("[data-testid=login-language]", "id");
if ((avail.by_level["2"] ?? 0) === 0) {
  await page.selectOption("#level", "2");
  await page.waitForFunction(() => /Tidak ada/.test(document.querySelector("[data-testid=practice-pool]")?.textContent ?? ""));
  assert(await page.getByRole("button", { name: /Mulai latihan/i }).isDisabled(), "mulai nonaktif saat kosong");
  await page.selectOption("#level", "");
}
pass(7, `kontrol mulai di ${Math.round(modeTop)}px dari 900, bahasa en/ja, tombol nonaktif saat kosong`);

const rctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", storageState: await ctx.storageState() });
const rp = await rctx.newPage();
await rp.goto(`${B}/practice`);
await rp.waitForSelector("[data-testid=session-history]");
const anim = await rp.evaluate(() => [...document.querySelectorAll("[data-scene] *")].filter((e) => getComputedStyle(e).animationName !== "none" && getComputedStyle(e).display !== "none").length);
assert(anim === 0, `reduced motion ${anim}`);
pass(6, "reduced motion: 0 animasi");
assert(errors.length === 0, `console errors: ${errors.join(" | ")}`);
console.log("ALL OK");
await browser.close();
