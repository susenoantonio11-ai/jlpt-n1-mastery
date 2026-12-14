import { chromium } from "playwright-core";
const out = process.env.OUT || "./screenshots";
import { mkdirSync } from "node:fs"; mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "id-ID" });
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("response", (r) => r.status() >= 400 && console.log("HTTP", r.status(), r.url()));
page.on("pageerror", (e) => errors.push(String(e)));
const B = process.env.BASE_URL || "http://localhost:3000";

await page.goto(`${B}/dashboard`);
console.log("redirected to:", page.url());
await page.screenshot({ path: `${out}/01-login.png` });
// validation
await page.click("button[type=submit]");
console.log("client validation shown:", await page.locator("text=Format email tidak valid").count());
await page.fill("#email", "demo@example.com");
await page.fill("#password", "salah123");
await page.click("button[type=submit]");
await page.waitForSelector("text=Email atau password salah");
console.log("wrong password msg ok");
await page.fill("#password", "DemoPass123!");
await page.click("button[type=submit]");
await page.waitForURL("**/dashboard");
await page.waitForSelector("text=Aktivitas mingguan");
await page.waitForTimeout(800);
await page.screenshot({ path: `${out}/02-dashboard-light.png`, fullPage: true });
console.log("h1:", await page.locator("h1").first().textContent());

// dark mode
await page.click("button[aria-label='Ganti tema']");
await page.click("text=Gelap");
await page.waitForTimeout(500);
await page.screenshot({ path: `${out}/03-dashboard-dark.png`, fullPage: true });

// placeholder page and settings
await page.click("a[href='/import']");
await page.waitForSelector("text=Belum tersedia");
await page.screenshot({ path: `${out}/04-import-placeholder.png` });
await page.click("a[href='/settings']");
await page.fill("#target", "25");
await page.click("text=Simpan");
await page.waitForSelector("text=Pengaturan disimpan");
console.log("settings saved");

// session refresh: delete access cookie, dashboard should still load via refresh
await ctx.clearCookies({ name: "jlpt_access" });
await page.goto(`${B}/dashboard`);
await page.waitForSelector("text=Aktivitas mingguan");
console.log("refresh flow ok, target shown:", await page.locator("text=/\\/25/").count() > 0);

// mobile
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(400);
await page.screenshot({ path: `${out}/05-dashboard-mobile.png`, fullPage: true });
await page.click("button[aria-label='Buka navigasi']");
await page.waitForTimeout(400);
await page.screenshot({ path: `${out}/06-mobile-nav.png` });
await page.keyboard.press("Escape");

// logout
await page.setViewportSize({ width: 1440, height: 1000 });
await page.click("button[aria-label='Menu akun']:visible");
await page.click("text=Keluar");
await page.waitForURL("**/login");
await page.goto(`${B}/dashboard`);
console.log("after logout url:", page.url());

// register new empty user
await page.goto(`${B}/register`);
const email = `e2e${Date.now()}@example.com`;
await page.fill("#display_name", "Antonio");
await page.fill("#email", email);
await page.fill("#password", "Rahasia12345");
await page.click("button[type=submit]");
await page.waitForURL("**/dashboard");
await page.waitForSelector("text=Belum ada aktivitas belajar");
await page.screenshot({ path: `${out}/07-dashboard-new-user.png`, fullPage: true });
console.log("new user empty state ok");
console.log("console errors:", errors);
await browser.close();
