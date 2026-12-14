// e2e dashboard MANABI (four seasons): data tetap, navigasi, chart, dark mode, responsif, tanpa console error.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");
const BASE = process.env.BASE ?? "http://localhost:3000";
const OUT = process.env.OUT ?? "/tmp";
const results = [];
const check = (name, ok, extra = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };

const browser = await chromium.launch();
async function login(ctxOpts) {
  const ctx = await browser.newContext(ctxOpts);
  const p = await ctx.newPage();
  const errors = [];
  p.on("console", (m) => m.type() === "error" && !/instant navigation/.test(m.text()) && errors.push(m.text()));
  p.on("pageerror", (e) => errors.push(String(e)));
  await p.goto(`${BASE}/login`);
  await p.fill("#email", "demo@example.com");
  await p.fill("#password", "DemoPass123!");
  await p.click("button[type=submit]");
  await p.waitForURL("**/dashboard");
  await p.getByText("Progres bank soal").waitFor();
  await p.waitForTimeout(1200);
  return { ctx, p, errors };
}

{
  const { ctx, p, errors } = await login({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  // Data asli dari API, bukan dummy
  const api = await p.evaluate(async () => (await fetch("/api/v1/dashboard/summary")).json());
  check("progres bank soal = data API", await p.getByText(`${api.totals.progress_pct.toFixed(0)}%`).first().isVisible());
  check("target harian = data API", await p.getByText(`${api.daily_target.answered_today}/${api.daily_target.target}`).first().isVisible());
  check("sapaan Jepang", ["おはようございます", "こんにちは", "こんばんは"].includes((await p.locator("[data-testid=greeting-ja]").innerText()).trim()));
  check("kotak akun demo dihapus", (await p.getByText("Akun demo", { exact: true }).count()) === 0);
  check("latar Four Seasons hanya di dashboard", (await p.locator("[data-scene=four-seasons]").count()) === 1);
  check("branding MANABI di sidebar", await p.locator("aside").getByRole("link", { name: /MANABI/ }).isVisible());
  check("tidak ada teks JLPT N1 Mastery", (await p.locator("body").innerText()).includes("JLPT N1 Mastery") === false);
  check("teks Phase usang hilang", !/tersedia di Phase/.test(await p.locator("body").innerText()));
  const navCount = await p.locator("aside nav a").count();
  check("14 menu sidebar tetap", navCount === 14, String(navCount));
  check("menu aktif Dashboard", (await p.locator('aside nav a[aria-current="page"]').innerText()).includes("Dashboard"));
  check("chart mingguan dirender", (await p.locator(".recharts-bar-rectangle, .recharts-rectangle").count()) > 0);
  // Lapisan latar tidak menghalangi klik
  const pe = await p.evaluate(() => getComputedStyle(document.querySelector("[data-scene=four-seasons]")).pointerEvents);
  check("latar pointer-events none", pe === "none", pe);
  await p.screenshot({ path: `${OUT}/dashboard-desktop.png` });
  await p.screenshot({ path: `${OUT}/dashboard-desktop-full.png`, fullPage: true });
  // Semua link sidebar bisa dibuka
  const hrefs = await p.locator("aside nav a").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  let bad = [];
  for (const h of hrefs) {
    const r = await p.request.get(`${BASE}${h}`);
    if (r.status() >= 400) bad.push(`${h}:${r.status()}`);
  }
  check("semua link navigasi 200", bad.length === 0, bad.join(","));
  // Refresh tetap jalan
  await p.getByRole("button", { name: "Muat ulang" }).click();
  await p.waitForTimeout(800);
  check("muat ulang tanpa error", await p.getByText("Progres bank soal").isVisible());
  check("desktop tanpa console error", errors.length === 0, errors.join(" | "));
  await ctx.close();
}
{
  const { ctx, p, errors } = await login({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  await p.screenshot({ path: `${OUT}/dashboard-dark.png` });
  check("dark mode aktif", await p.evaluate(() => document.documentElement.classList.contains("dark")));
  check("dark tanpa console error", errors.length === 0, errors.join(" | "));
  await ctx.close();
}
{
  const { ctx, p, errors } = await login({ viewport: { width: 900, height: 1100 } });
  await p.screenshot({ path: `${OUT}/dashboard-tablet.png` });
  check("tablet tanpa scroll horizontal", await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await p.getByRole("button", { name: "Buka navigasi" }).click();
  await p.waitForTimeout(400);
  check("sidebar collapsible (sheet) terbuka", await p.getByRole("dialog").getByRole("link", { name: /MANABI/ }).isVisible());
  check("tablet tanpa console error", errors.length === 0, errors.join(" | "));
  await ctx.close();
}
{
  const { ctx, p, errors } = await login({ ...devices["iPhone 13"] });
  await p.screenshot({ path: `${OUT}/dashboard-mobile.png`, fullPage: true });
  check("mobile tanpa scroll horizontal", await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  check("mobile tanpa console error", errors.length === 0, errors.join(" | "));
  await ctx.close();
}
await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
