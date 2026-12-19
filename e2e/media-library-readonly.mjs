// E2E Media Library baca-saja: setiap kartu di daftar Resources hanya berstatus "Resource" dan
// TIDAK boleh mengarah ke Learning Workspace (/practice/materials/...) atau halaman belajar lain.
// Pakai: BASE_URL=https://manabi.nexstudio.id node e2e/media-library-readonly.mjs
//   Opsional EMAIL + PASSWORD untuk akun yang sudah ada (misalnya admin). Tanpa itu dibuat akun smoke-* baru.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH || "/opt/node-tools/node_modules/playwright")); }

const B = process.env.BASE_URL || "http://localhost:3000";
const assert = (c, m) => { if (!c) throw new Error(m); };
const pass = (n, s) => console.log(`✓ TEST ${n}: ${s}`);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-US" });
const page = await ctx.newPage();
await page.goto(`${B}/login`);
if (process.env.EMAIL && process.env.PASSWORD) {
  const r = await page.request.post(`${B}/api/v1/auth/login`, { data: { email: process.env.EMAIL, password: process.env.PASSWORD } });
  assert(r.ok(), `login ${r.status()}`);
} else {
  const email = `smoke-media-ro-${Date.now()}@example.com`;
  const r = await page.request.post(`${B}/api/v1/auth/register`, { data: { email, password: "Password123", display_name: "Smoke Media RO" } });
  assert(r.ok(), `register ${r.status()}`);
}

// 1. API: tidak ada tautan workspace di respons analitik
const api = await page.request.get(`${B}/api/v1/media/analytics`);
assert(api.ok(), `analytics ${api.status()}`);
const body = await api.text();
const data = JSON.parse(body);
assert(!body.includes("/practice/materials"), "respons analitik tidak boleh memuat tautan workspace");
for (const r of data.resources) {
  assert(r.status === "resource", `status resource ${r.title}: ${r.status}`);
  assert(!("material_id" in r) && !("in_learning_center" in r), `field tautan masih ada di ${r.title}`);
}
pass(1, `API /media/analytics: ${data.resources.length} resource, semua status "resource", tanpa material_id`);

// 2. UI: kartu tanpa tautan/tombol, label status konsisten
await page.goto(`${B}/media`);
await page.waitForSelector("[data-testid=media-analytics]");
await page.waitForFunction(() => document.querySelectorAll("[data-testid=mla-resource]").length > 0 || document.querySelector(".cs-empty"));
const cards = page.locator("[data-testid=mla-resource]");
const n = await cards.count();
assert(n === data.resources.length, `jumlah kartu ${n} vs API ${data.resources.length}`);
assert(await cards.locator("a, button, [role=link], [role=button]").count() === 0, "kartu resource tidak boleh punya tautan/tombol");
const labels = await page.locator("[data-testid=mla-resource-status]").allTextContents();
assert(labels.length === n && labels.every((x) => x.trim() === labels[0].trim()), `label status tidak konsisten: ${labels}`);
assert(await page.locator("[data-testid=media-analytics] a[href*='/practice']").count() === 0, "Media Library tidak boleh menaut ke halaman belajar");
pass(2, `${n} kartu, tanpa tautan/tombol, label status "${labels[0] ?? "-"}"`);

// 3. Klik kartu dan batang grafik tetap di /media (filter boleh, navigasi tidak)
if (n) {
  await cards.first().click();
  await page.waitForTimeout(500);
  assert(new URL(page.url()).pathname === "/media", `klik kartu pindah ke ${page.url()}`);
}
const bar = page.locator("[data-testid=media-analytics] li > button[aria-pressed]").first();
if (await bar.count()) {
  await bar.click();
  await page.waitForTimeout(500);
  assert(new URL(page.url()).pathname === "/media", `klik batang pindah ke ${page.url()}`);
}
pass(3, "klik kartu dan batang grafik tetap di /media");

await browser.close();
console.log("SEMUA TEST LULUS");
