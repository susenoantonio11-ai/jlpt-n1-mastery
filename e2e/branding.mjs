// E2E identitas brand MANABI: logo horizontal tunggal (simbol momiji 学び + MANABI + tagline) di login,
// register, dan sidebar semua halaman (profil di atas, logo di bawahnya), favicon set, manifest, OG image.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const BASE = process.env.BASE ?? "http://localhost:3000";
const results = [];
const check = (name, ok, extra = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };
const ROUTES = ["/dashboard", "/practice", "/mock-exam", "/tutor", "/cards", "/questions", "/import", "/media", "/grammar",
  "/library/kanji", "/library/vocabulary", "/analytics", "/planner", "/settings"];
const OLD = /manabi-emblem|manabi-mark\.png|\/icons\/manabi-|apple-icon|\/icon\.png/;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
const errors = [];
p.on("console", (m) => m.type() === "error" && !m.text().includes("instant navigation") && errors.push(m.text()));
p.on("pageerror", (e) => !String(e).includes("instant navigation") && errors.push(String(e)));
const oldReq = [];
p.on("request", (r) => OLD.test(r.url()) && oldReq.push(r.url()));

async function markLoaded(sel) {
  return p.locator(sel).evaluate((img) => img.complete && img.naturalWidth > 0 && img.getAttribute("src") === "/brand/manabi-mark.svg");
}

for (const path of ["/login", "/register"]) {
  await p.goto(`${BASE}${path}`);
  await p.waitForTimeout(1000);
  check(`${path}: logo horizontal tampil`, await p.getByTestId("auth-logo").isVisible());
  check(`${path}: simbol SVG termuat`, await markLoaded("[data-testid=auth-logo-mark]"));
  check(`${path}: tagline`, (await p.getByTestId("auth-logo-tagline").textContent()) === "学び続ける、成長する");
  const box = { m: await p.getByTestId("auth-logo-mark").boundingBox(), t: await p.locator("[data-testid=auth-logo] .manabi-logo-name").boundingBox() };
  check(`${path}: simbol di kiri MANABI`, box.m.x + box.m.width <= box.t.x);
}

// head: favicon, apple-touch, manifest, OG
const head = await p.evaluate(() => ({
  icons: [...document.querySelectorAll("link[rel~=icon],link[rel=apple-touch-icon]")].map((l) => l.getAttribute("href")),
  manifest: document.querySelector("link[rel=manifest]")?.getAttribute("href"),
  og: document.querySelector("meta[property='og:image']")?.getAttribute("content"),
}));
check("head: favicon.svg", head.icons.some((h) => h.startsWith("/brand/favicon.svg")), JSON.stringify(head.icons));
check("head: favicon-96x96.png", head.icons.some((h) => h.startsWith("/brand/favicon-96x96.png")));
check("head: apple-touch-icon", head.icons.some((h) => h.startsWith("/brand/apple-touch-icon.png")));
check("head: favicon.ico", head.icons.some((h) => h.startsWith("/favicon.ico")));
check("head: og:image baru", (head.og ?? "").includes("/brand/og-image.jpg"), head.og);
for (const url of ["/favicon.ico", "/brand/favicon.svg", "/brand/favicon-96x96.png", "/brand/apple-touch-icon.png",
  "/brand/icon-192.png", "/brand/icon-512.png", "/brand/icon-maskable-512.png", "/brand/og-image.jpg", "/brand/manabi-logo-horizontal.svg"]) {
  const r = await p.request.get(`${BASE}${url}`);
  check(`aset ${url} 200`, r.status() === 200, `${r.status()} ${r.headers()["content-type"]}`);
}
const mf = await (await p.request.get(`${BASE}${head.manifest}`)).json();
check("manifest: ikon brand + maskable", mf.icons.every((i) => i.src.startsWith("/brand/")) && mf.icons.some((i) => i.purpose === "maskable"));

// login lalu cek sidebar di semua halaman
await p.goto(`${BASE}/login`);
await p.fill("input[type=email]", "demo@example.com");
await p.fill("input[type=password]", "DemoPass123!");
await p.click("button[type=submit]");
await p.waitForURL("**/dashboard");
await p.waitForTimeout(1500);
const me = await p.evaluate(async () => (await fetch("/api/v1/users/me")).json());
// Desain Dashboard Momiji: akun pindah ke kanan atas topbar, sidebar diawali logo
const prof = p.getByTestId("topbar-account");
check("topbar: menu akun berisi nama asli", (await prof.textContent()).includes(me.display_name), me.display_name);
const lb = await p.getByTestId("sidebar-logo").boundingBox();
check("sidebar: logo di puncak sidebar", lb.y < 60, `${lb.y}`);
check("sidebar: logo muat di lebar sidebar", lb.x >= 0 && lb.x + lb.width <= 256, `${lb.width}`);
for (const r of ROUTES) {
  await p.goto(`${BASE}${r}`);
  await p.waitForTimeout(900);
  check(`${r}: logo sidebar + simbol`, (await p.getByTestId("sidebar-logo").isVisible()) && (await markLoaded("[data-testid=sidebar-logo-mark]")));
}
check("tidak ada request aset logo lama", oldReq.length === 0, oldReq.join(","));
await prof.click();
check("profil membuka menu akun (Keluar)", await p.getByRole("menuitem", { name: "Keluar" }).isVisible());
await p.keyboard.press("Escape");

// HP: navigasi berisi profil + logo, tanpa overflow
const state = await ctx.storageState();
const m = await browser.newContext({ viewport: { width: 390, height: 844 }, storageState: state });
const mp = await m.newPage();
await mp.goto(`${BASE}/dashboard`);
await mp.waitForTimeout(1200);
check("HP: tanpa overflow horizontal", (await mp.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0);
await mp.click("button[aria-label='Buka navigasi']");
await mp.waitForTimeout(600);
const sheet = mp.locator("[data-slot=sheet-content]");
check("HP: panel navigasi berisi logo, akun tetap di topbar", (await sheet.getByTestId("sidebar-logo").isVisible()) && (await mp.getByTestId("topbar-account").isVisible()));
check("tanpa error console", errors.length === 0, errors.join(" | "));

await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
