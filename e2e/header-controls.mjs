// E2E kontrol global kanan atas (pemilih bahasa + tema): satu komponen di semua halaman dan login/register,
// ringkas (tinggi 34-38px, font 12-13px), sejajar, tersimpan saat navigasi, responsif tanpa overflow.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const BASE = process.env.BASE ?? "http://localhost:3000";
const OUT = process.env.OUT ?? "/tmp";
const results = [];
const check = (name, ok, extra = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };
const ROUTES = ["/dashboard", "/practice", "/mock-exam", "/tutor", "/cards", "/questions", "/import", "/media", "/grammar",
  "/library/kanji", "/library/vocabulary", "/analytics", "/planner", "/settings"];

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
const errors = [];
p.on("console", (m) => m.type() === "error" && !m.text().includes("instant navigation") && errors.push(m.text()));
p.on("pageerror", (e) => !String(e).includes("instant navigation") && errors.push(String(e)));

async function geom(page) {
  return page.evaluate(() => {
    const sel = document.querySelectorAll("[data-testid=login-language]");
    const lang = sel[0]?.getBoundingClientRect();
    const th = document.querySelectorAll("[data-testid=theme-toggle]");
    const tb = th[0]?.getBoundingClientRect();
    return {
      nLang: sel.length, nTheme: th.length,
      langH: lang && Math.round(lang.height), font: sel[0] && parseFloat(getComputedStyle(sel[0]).fontSize),
      langR: lang && Math.round(lang.right), langTop: lang && Math.round(lang.top),
      themeL: tb && Math.round(tb.left), themeTop: tb && Math.round(tb.top), themeR: tb && Math.round(tb.right),
      vw: innerWidth, sw: document.documentElement.scrollWidth,
    };
  });
}
function okGeom(g, label, rightLimit = 80) {
  check(`${label}: tepat satu pemilih bahasa + satu tombol tema`, g.nLang === 1 && g.nTheme === 1, `${g.nLang}/${g.nTheme}`);
  check(`${label}: ringkas (34-38px, font 12-13px)`, g.langH >= 34 && g.langH <= 38 && g.font >= 12 && g.font <= 13, `${g.langH}px ${g.font}px`);
  check(`${label}: tema tepat di kanan bahasa, sejajar`, g.themeL >= g.langR && g.themeL - g.langR <= 12 && Math.abs(g.themeTop - g.langTop) <= 2);
  check(`${label}: di pojok kanan atas`, g.vw - g.themeR <= rightLimit && g.langTop < 80, `right gap ${g.vw - g.themeR}, top ${g.langTop}`);
  check(`${label}: tanpa overflow horizontal`, g.sw <= g.vw);
}

// login dan register
for (const path of ["/login", "/register"]) {
  await p.goto(`${BASE}${path}`);
  await p.waitForTimeout(1000);
  okGeom(await geom(p), path);
}
await p.selectOption("#login-language", "en");
await p.goto(`${BASE}/login`);
await p.waitForTimeout(800);
check("bahasa tersimpan dari register ke login", (await p.inputValue("#login-language")) === "en");
await p.selectOption("#login-language", "id");

await p.fill("input[type=email]", "demo@example.com");
await p.fill("input[type=password]", "DemoPass123!");
await p.click("button[type=submit]");
await p.waitForURL("**/dashboard");
await p.waitForTimeout(1200);
for (const r of ROUTES) {
  await p.goto(`${BASE}${r}`);
  await p.waitForTimeout(900);
  okGeom(await geom(p), r);
}

// pilih bahasa di satu halaman, tetap aktif di halaman lain
await p.goto(`${BASE}/analytics`);
await p.waitForTimeout(900);
await p.selectOption("#login-language", "ja");
await p.waitForTimeout(300);
check("ja: html lang", (await p.evaluate(() => document.documentElement.lang)) === "ja");
await p.getByRole("link", { name: "Practice Center" }).click();
await p.waitForURL("**/practice");
await p.waitForTimeout(900);
check("ja tetap aktif setelah pindah halaman (navigasi klien)", (await p.inputValue("#login-language")) === "ja");
await p.goto(`${BASE}/mock-exam`);
await p.waitForTimeout(900);
check("ja tetap aktif setelah reload halaman lain", (await p.inputValue("#login-language")) === "ja");
await p.getByTestId("theme-toggle").click();
check("menu tema ikut bahasa (ダーク)", await p.getByRole("menuitemradio", { name: "ダーク" }).isVisible());
await p.getByRole("menuitemradio", { name: "ダーク" }).click();
await p.waitForTimeout(300);
check("tema gelap aktif", await p.evaluate(() => document.documentElement.classList.contains("dark")));
await p.goto(`${BASE}/planner`);
await p.waitForTimeout(900);
check("tema gelap tersimpan saat navigasi", await p.evaluate(() => document.documentElement.classList.contains("dark")));
await p.screenshot({ path: `${OUT}/header-controls-dark.png` });
await p.getByTestId("theme-toggle").click();
await p.getByRole("menuitemradio", { name: "ライト" }).click();
await p.selectOption("#login-language", "id");
await p.waitForTimeout(300);

// tablet dan HP
const state = await ctx.storageState();
for (const [w, h] of [[900, 1100], [390, 844]]) {
  const c = await browser.newContext({ viewport: { width: w, height: h }, storageState: state });
  const mp = await c.newPage();
  for (const r of ["/dashboard", "/practice", "/planner", "/settings"]) {
    await mp.goto(`${BASE}${r}`);
    await mp.waitForTimeout(900);
    const g = await geom(mp);
    okGeom(g, `${w}px ${r}`, 70);
    const menu = await mp.locator("button[aria-label='Buka navigasi']").boundingBox();
    const lang = await mp.locator("#login-language").boundingBox();
    check(`${w}px ${r}: tidak bertabrakan dengan tombol navigasi`, menu.x + menu.width < lang.x);
  }
  await mp.screenshot({ path: `${OUT}/header-controls-${w}.png` });
  await c.close();
}
check("tanpa error console", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
