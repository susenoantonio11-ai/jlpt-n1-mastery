// e2e Dashboard Momiji (desain disetujui Des 2026): data asli dari API, susunan mockup, navigasi, responsif, dark mode,
// tanpa console error. Pakai: BASE=http://localhost:3000 OUT=/tmp node e2e/dashboard.mjs (akun demo dari scripts.seed).
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const BASE = process.env.BASE ?? "http://localhost:3000";
const OUT = process.env.OUT ?? "/tmp";
const EMAIL = process.env.E2E_EMAIL ?? "demo@example.com";
const PASSWORD = process.env.E2E_PASSWORD ?? "DemoPass123!";
const results = [];
const check = (name, ok, extra = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };

const browser = await chromium.launch();
async function login(ctxOpts) {
  const ctx = await browser.newContext(ctxOpts);
  await ctx.addInitScript(() => localStorage.setItem("manabi.locale", "en"));
  const p = await ctx.newPage();
  const errors = [];
  p.on("console", (m) => m.type() === "error" && !/instant navigation/.test(m.text()) && errors.push(m.text()));
  p.on("pageerror", (e) => errors.push(String(e)));
  await p.goto(`${BASE}/login`);
  await p.fill("#email", EMAIL);
  await p.fill("#password", PASSWORD);
  await p.click("button[type=submit]");
  await p.waitForURL("**/dashboard");
  await p.getByText("Study Progress").waitFor();
  await p.waitForTimeout(1500);
  return { ctx, p, errors };
}

{
  const { ctx, p, errors } = await login({ viewport: { width: 1672, height: 941 }, deviceScaleFactor: 2 });
  const api = await p.evaluate(async () => (await fetch("/api/v1/dashboard/summary")).json());
  check("Study Progress = data API", await p.getByText(`${api.totals.progress_pct.toFixed(0)}%`).first().isVisible());
  check("Daily Target = data API", await p.getByText(`${api.daily_target.answered_today}/${api.daily_target.target}`).first().isVisible());
  check("sapaan Jepang", ["おはようございます", "こんにちは", "こんばんは"].includes((await p.getByTestId("greeting-ja").innerText()).trim()));
  for (const s of ["Study Progress", "Overall Accuracy", "Study Streak", "Daily Target", "Weekly Activity", "Performance by Category", "Start Learning", "Exam Score", "Mock Exam Score", "Study Schedule"])
    check(`bagian "${s}" ada`, await p.getByText(s, { exact: true }).first().isVisible());
  check("tidak ada Question Bank Progress", (await p.getByText(/question bank progress/i).count()) === 0);
  check("wordmark sidebar hanya MANABI (tanpa 学び di sampingnya)", (await p.locator(".manabi-sidebar .manabi-logo-name").innerText()).trim() === "MANABI");
  check("logo sidebar memakai daun momiji", ((await p.getByTestId("sidebar-logo-mark").getAttribute("src")) ?? "").includes("manabi-leaf"));
  const bg = await p.evaluate(() => [".manabi-sidebar", ".manabi-topbar", ".manabi-home .md-stat", ".manabi-home .md-panel", ".md-linkcard:not(.is-featured)"].map((s) => getComputedStyle(document.querySelector(s)).backgroundColor));
  check("sidebar, topbar, kartu putih", bg.every((c) => c === "rgb(255, 255, 255)" || c.startsWith("linear")), bg.join(" "));
  check("latar Momiji hanya lapisan (pointer-events none)", (await p.evaluate(() => getComputedStyle(document.querySelector("[data-scene=momiji-dashboard]")).pointerEvents)) === "none");
  check("chart mingguan dirender", (await p.locator(".recharts-line").count()) > 0);
  check("4 mode Start Learning", (await p.locator("[data-testid^=dash-mode-]").count()) === 4);
  check("menu aktif Dashboard", (await p.locator('aside nav a[aria-current="page"]').innerText()).includes("Dashboard"));
  check("notifikasi di topbar", await p.getByTestId("topbar-notifications").isVisible());
  check("akun di topbar", await p.getByTestId("topbar-account").isVisible());
  const hrefs = await p.locator("[data-testid^=dash-]").evaluateAll((as) => as.map((a) => a.getAttribute("href")).filter(Boolean));
  const bad = [];
  for (const h of hrefs) { const r = await p.request.get(`${BASE}${h}`); if (r.status() >= 400) bad.push(`${h}:${r.status()}`); }
  check("semua tautan kartu dashboard terbuka", bad.length === 0, `${hrefs.length} link ${bad.join(",")}`);
  await p.screenshot({ path: `${OUT}/dashboard-desktop.png` });
  await p.screenshot({ path: `${OUT}/dashboard-desktop-full.png`, fullPage: true });
  await p.getByTestId("dash-mode-random").click();
  await p.waitForURL("**/practice?**mode=random**");
  check("Random membuka Learning Center mode random", p.url().includes("mode=random"));
  check("desktop tanpa console error", errors.length === 0, errors.join(" | "));
  await ctx.close();
}
for (const [name, vp] of [["tablet", { width: 1024, height: 1200 }], ["mobile", { width: 390, height: 844 }]]) {
  const { ctx, p, errors } = await login({ viewport: vp, deviceScaleFactor: 2 });
  check(`${name}: tanpa overflow horizontal`, (await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0);
  await p.screenshot({ path: `${OUT}/dashboard-${name}.png`, fullPage: true });
  check(`${name}: tanpa console error`, errors.length === 0, errors.join(" | "));
  await ctx.close();
}
{
  const { ctx, p, errors } = await login({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  await p.evaluate(() => { localStorage.setItem("theme", "dark"); });
  await p.reload(); await p.getByText("Study Progress").waitFor(); await p.waitForTimeout(1000);
  await p.screenshot({ path: `${OUT}/dashboard-dark.png` });
  check("dark: tanpa console error", errors.length === 0, errors.join(" | "));
  await ctx.close();
}
await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
