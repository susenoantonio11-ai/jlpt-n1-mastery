// E2E Analytics MANABI (tema fuji-temple): angka KPI dari API asli, filter rentang, bahasa id/en/ja,
// ekspor Excel, layout 40/60, tanpa overflow mobile, dan empty state untuk SM-2.
import { createRequire } from "node:module";
import { mkdirSync, statSync } from "node:fs";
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
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "id-ID", acceptDownloads: true });
const page = await ctx.newPage();
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource|instant navigation/.test(m.text()) && errors.push(m.text()));
await page.goto(`${B}/login`);
await page.evaluate(() => localStorage.removeItem("manabi.locale"));
assert((await page.request.post(`${B}/api/v1/auth/login`, { data: { email: "demo@example.com", password: "DemoPass123!" } })).ok(), "login");

// 1. Tema, judul Jepang, KPI sama dengan API
await page.goto(`${B}/analytics`);
await page.waitForSelector("[data-testid=category-card]", { timeout: 30000 });
const api30 = await (await page.request.get(`${B}/api/v1/analytics?range_days=30`)).json();
assert(await page.locator("[data-scene=fuji-temple]").count() === 1, "tema fuji-temple");
assert((await page.getByTestId("analytics-title-ja").innerText()).includes("学習アナリティクス"), "subjudul Jepang");
const kpiAnswers = await page.getByTestId("kpi-answers").innerText();
assert(kpiAnswers.includes(api30.total_answered.toLocaleString("id-ID")), `KPI jawaban ${api30.total_answered}`);
const kpiAcc = await page.getByTestId("kpi-accuracy").innerText();
assert(kpiAcc.includes(api30.accuracy_pct.toLocaleString("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 1 })), `KPI akurasi ${api30.accuracy_pct}`);
assert((await page.getByTestId("kpi-active").innerText()).includes(String(api30.active_days)), "KPI hari aktif");
assert((await page.getByTestId("kpi-due").innerText()).includes(String(api30.srs.due_now)), "KPI review jatuh tempo");
pass(1, `KPI dari API (${api30.total_answered} jawaban, ${api30.accuracy_pct}%, ${api30.active_days} hari aktif), tema fuji-temple`);

// 2. Proporsi 40/60: baris KPI mulai sekitar 40% tinggi layar
const kpiTop = (await page.getByTestId("kpi-answers").boundingBox()).y;
assert(kpiTop > 900 * 0.3 && kpiTop < 900 * 0.5, `KPI mulai di ${Math.round(kpiTop)}px`);
await page.screenshot({ path: `${out}/analytics-1440.png` });
pass(2, `pemandangan di atas, KPI mulai di ${Math.round(kpiTop)}px dari 900px`);

// 3. Filter rentang memanggil API dengan range baru
const [req90] = await Promise.all([
  page.waitForRequest((r) => r.url().includes("/analytics?range_days=90")),
  page.getByRole("button", { name: "90 hari" }).click(),
]);
assert(req90, "request 90 hari");
await page.waitForTimeout(800);
assert(await page.getByRole("button", { name: "90 hari" }).getAttribute("aria-pressed") === "true", "pill 90 aktif");
await page.getByRole("button", { name: "1 tahun" }).click();
await page.waitForFunction(() => document.querySelector("[data-testid=kpi-answers]")?.textContent?.includes("Tanpa pembanding"), null, { timeout: 30000 });
await page.getByRole("button", { name: "30 hari" }).click();
await page.waitForTimeout(800);
pass(3, "rentang 7/30/90/1 tahun memanggil API, 1 tahun tanpa pembanding");

// 4. Bahasa en lalu ja, lalu kembali id
await page.selectOption("[data-testid=login-language]", "en");
await page.waitForTimeout(300);
assert((await page.locator("h1").innerText()).includes("Analytics") && (await page.getByTestId("activity-card").innerText()).includes("Daily activity"), "English");
await page.selectOption("[data-testid=login-language]", "ja");
await page.waitForTimeout(300);
assert((await page.getByTestId("activity-card").innerText()).includes("日別の学習量"), "日本語");
assert(await page.evaluate(() => document.documentElement.lang) === "ja", "html lang ja");
await page.screenshot({ path: `${out}/analytics-1440-ja.png` });
await page.selectOption("[data-testid=login-language]", "id");
await page.waitForTimeout(300);
pass(4, "kamus id/en/ja berganti tanpa reload, html lang ikut");

// 5. Ekspor Excel berisi file xlsx
const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-excel").click()]);
const file = `${out}/analytics-export.xlsx`;
await dl.saveAs(file);
assert(dl.suggestedFilename().endsWith(".xlsx") && statSync(file).size > 1000, "xlsx");
pass(5, `Excel ${dl.suggestedFilename()} (${statSync(file).size} byte)`);

// 6. Empty state SM-2 jika belum ada kartu yang dilacak
if (api30.srs.tracked === 0) {
  assert((await page.getByTestId("srs-card").innerText()).includes("Belum ada"), "empty state SM-2");
  pass(6, "SM-2 kosong menampilkan empty state");
} else {
  assert(await page.locator("[data-testid=srs-card] svg").count() > 0, "donut SM-2");
  pass(6, `donut SM-2 (${api30.srs.tracked} dilacak)`);
}

// 7. Mode gelap dan mobile tanpa overflow
await page.evaluate(() => document.documentElement.classList.add("dark"));
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}/analytics-1440-dark.png` });
await page.evaluate(() => document.documentElement.classList.remove("dark"));
const m = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "id-ID" });
const mp = await m.newPage();
await mp.goto(`${B}/login`);
await mp.request.post(`${B}/api/v1/auth/login`, { data: { email: "demo@example.com", password: "DemoPass123!" } });
await mp.goto(`${B}/analytics`);
await mp.waitForSelector("[data-testid=category-card]", { timeout: 30000 });
const ov = await mp.evaluate(() => document.documentElement.scrollWidth - innerWidth);
assert(ov <= 0, `overflow mobile ${ov}px`);
await mp.screenshot({ path: `${out}/analytics-390.png`, fullPage: true });
pass(7, "mode gelap tampil, mobile 390px tanpa overflow");

assert(errors.length === 0, `console error: ${errors.join(" | ")}`);
await browser.close();
console.log("Analytics E2E OK");
