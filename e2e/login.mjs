// e2e halaman login bertema Jepang: tampilan desktop/mobile, validasi, error, toggle, login nyata.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");
const BASE = process.env.BASE ?? "http://localhost:3000";
const OUT = process.env.OUT ?? "/tmp";
const results = [];
const check = (name, ok, extra = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };

const browser = await chromium.launch();
async function page(ctxOpts) {
  const ctx = await browser.newContext(ctxOpts);
  const p = await ctx.newPage();
  const errors = [];
  // Error dev-only Next "instant navigation" juga muncul di main, bukan bug halaman ini
  p.on("console", (m) => m.type() === "error" && !m.text().includes("instant navigation") && errors.push(m.text()));
  p.on("pageerror", (e) => errors.push(String(e)));
  return { ctx, p, errors };
}

// Pemilih bahasa: ganti instan, <html lang>, validasi ikut bahasa, tersimpan setelah reload
{
  const { ctx, p, errors } = await page({ viewport: { width: 1280, height: 800 } });
  const urls = [];
  p.on("request", (r) => urls.push(r.url()));
  await p.goto(`${BASE}/login`);
  await p.waitForTimeout(1000);
  const sel = p.getByRole("combobox", { name: "Bahasa" });
  check("selector bahasa bisa diakses (label)", await sel.isVisible());
  await sel.selectOption("ja");
  check("ja: heading ログイン", await p.getByRole("heading", { name: "ログイン" }).isVisible());
  check("ja: html lang", (await p.evaluate(() => document.documentElement.lang)) === "ja");
  check("ja: label パスワード", await p.getByLabel("パスワード", { exact: true }).isVisible());
  await p.getByRole("button", { name: "ログイン", exact: true }).click();
  check("ja: validasi berbahasa Jepang", await p.getByText("有効なメールアドレスを入力してください。").isVisible());
  check("ja: input email kosong (tanpa prefill)", (await p.getByLabel("メールアドレス").inputValue()) === "");
  await p.reload();
  await p.waitForTimeout(1200);
  check("ja: tersimpan setelah reload", await p.getByRole("heading", { name: "ログイン" }).isVisible());
  await p.getByRole("combobox", { name: "言語" }).selectOption("en");
  check("en: heading Sign in", await p.getByRole("heading", { name: "Sign in" }).isVisible());
  check("en: disclaimer", await p.getByText("not official JLPT scores").isVisible());
  await p.getByLabel("Email").fill("demo@example.com");
  await p.getByLabel("Password", { exact: true }).fill("salahsekali1");
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  const enErr = p.getByRole("alert").filter({ hasText: "Incorrect email or password" });
  await enErr.waitFor({ timeout: 8000 }).catch(() => {});
  check("en: error kredensial berbahasa Inggris", await enErr.isVisible());
  check("tidak ada request ke translator / host luar", urls.every((u) => u.startsWith(BASE) && !/translat/i.test(u)), urls.filter((u) => !u.startsWith(BASE)).join(" "));
  await p.getByRole("link", { name: "Create account" }).click();
  await p.waitForURL(/register/);
  check("en: register ikut bahasa", await p.getByRole("heading", { name: "Create account" }).isVisible());
  await p.screenshot({ path: `${OUT}/login-en-register.png` });
  check("bahasa tanpa console error", errors.filter((e) => !e.includes("401")).length === 0, errors.join(" | "));
  await ctx.close();
}

// Desktop
{
  const { ctx, p, errors } = await page({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await p.goto(`${BASE}/login`);
  await p.waitForTimeout(1200);
  check("gambar pemandangan termuat", await p.evaluate(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0)));
  await p.screenshot({ path: `${OUT}/login-desktop.png` });
  const noHScroll = await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const noVScroll = await p.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight);
  check("desktop tanpa scroll horizontal/vertikal", noHScroll && noVScroll);
  check("heading ログイン + nama Masuk untuk pembaca layar", await p.getByRole("heading", { name: /ログイン.*Masuk/ }).isVisible());
  check("panorama baru", (await p.locator(".login-pano-image").evaluate((e) => getComputedStyle(e).backgroundImage)).includes("manabi-login-momiji"));
  const ratio = await p.evaluate(() => document.querySelector("[data-testid=login-panel]").getBoundingClientRect().width / window.innerWidth);
  check("desktop panel ~30% (panorama ~70%)", ratio > 0.26 && ratio < 0.33, ratio.toFixed(3));
  check("ornamen panel dari mockup", (await p.locator(".login-deco-bot").evaluate((e) => getComputedStyle(e).backgroundImage)).includes("login-panel-bot"));
  const discBox = await p.getByText("bukan skor resmi JLPT").boundingBox();
  check("disclaimer di atas ornamen bawah", discBox.y + discBox.height < 900 - 90, String(discBox.y));
  const panelBox = await p.getByTestId("login-panel").boundingBox();
  check("panel penuh tinggi dan sampai tepi kanan", panelBox.height >= 899 && Math.abs(panelBox.x + panelBox.width - 1440) < 1);
  check("peribahasa terlihat", await p.getByText("継続は力なり").locator("visible=true").first().isVisible());
  check("logo MANABI", await p.getByText("MANABI", { exact: true }).locator("visible=true").first().isVisible());
  check("disclaimer skor", await p.getByText("bukan skor resmi JLPT").isVisible());
  check("judul tab MANABI", (await p.title()).includes("MANABI"));
  // validasi kosong
  await p.getByRole("button", { name: "Masuk" }).click();
  check("validasi email", await p.getByText("Format email tidak valid").isVisible());
  // toggle password
  await p.getByLabel("Kata sandi", { exact: true }).fill("rahasia123");
  await p.getByRole("button", { name: "Tampilkan kata sandi" }).click();
  check("toggle show password", (await p.getByLabel("Kata sandi", { exact: true }).getAttribute("type")) === "text");
  await p.getByRole("button", { name: "Sembunyikan kata sandi" }).click();
  // lupa kata sandi
  await p.getByRole("button", { name: "Lupa kata sandi?" }).click();
  check("info reset jujur", await p.getByText("Reset kata sandi lewat email belum tersedia").isVisible());
  // password salah -> error dari backend
  await p.getByLabel("Email").fill("demo@example.com");
  await p.getByLabel("Kata sandi", { exact: true }).fill("salahsekali1");
  await p.getByRole("button", { name: "Masuk" }).click();
  await p.getByRole("alert").first().waitFor({ timeout: 8000 });
  await p.screenshot({ path: `${OUT}/login-desktop-error.png` });
  check("error kredensial tampil", (await p.getByRole("alert").first().textContent()).length > 3);
  // login nyata tanpa "Ingat saya"
  await p.getByLabel("Kata sandi", { exact: true }).fill("DemoPass123!");
  await p.getByLabel("Ingat saya").uncheck();
  await p.getByRole("button", { name: "Masuk" }).click();
  await p.waitForURL(/dashboard/, { timeout: 15000 });
  check("login demo → dashboard", p.url().includes("/dashboard"));
  const cookies = await ctx.cookies();
  const hint = cookies.find((c) => c.name === "jlpt_session");
  check("Ingat saya off → cookie sesi", hint && hint.expires === -1 && hint.value === "s");
  // 401 dari percobaan password salah memang disengaja di atas
  const unexpected = errors.filter((e) => !e.includes("401"));
  check("desktop tanpa console error (selain 401 yang disengaja)", unexpected.length === 0, unexpected.join(" | "));
  await ctx.close();
}
// Desktop kecil 1280x720 + dark mode sistem
{
  const { ctx, p, errors } = await page({ viewport: { width: 1280, height: 720 }, colorScheme: "dark" });
  await p.goto(`${BASE}/login`);
  await p.waitForTimeout(1000);
  await p.screenshot({ path: `${OUT}/login-1280-dark.png` });
  check("1280 tanpa scroll horizontal", await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  check("1280 tanpa console error", errors.length === 0, errors.join(" | "));
  await ctx.close();
}
// Tablet 820x1180: tetap dua kolom
{
  const { ctx, p, errors } = await page({ viewport: { width: 820, height: 1180 } });
  await p.goto(`${BASE}/login`);
  await p.waitForTimeout(1000);
  await p.screenshot({ path: `${OUT}/login-tablet.png` });
  check("tablet tanpa scroll horizontal", await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  check("tablet tanpa console error", errors.length === 0, errors.join(" | "));
  await ctx.close();
}
// Mobile
{
  const { ctx, p, errors } = await page({ ...devices["iPhone 13"] });
  await p.goto(`${BASE}/login`);
  await p.waitForTimeout(1000);
  await p.screenshot({ path: `${OUT}/login-mobile.png`, fullPage: true });
  check("mobile tanpa scroll horizontal", await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  check("mobile peribahasa terlihat", await p.getByText("継続は力なり").locator("visible=true").first().isVisible());
  const h = await p.getByRole("button", { name: "Masuk" }).boundingBox();
  check("tombol touch-friendly (>=44px)", h && h.height >= 44);
  await p.goto(`${BASE}/register`);
  await p.waitForTimeout(800);
  await p.screenshot({ path: `${OUT}/register-mobile.png`, fullPage: true });
  check("register heading", await p.getByRole("heading", { name: /新規登録.*Daftar/ }).isVisible());
  check("mobile tanpa console error", errors.length === 0, errors.join(" | "));
  await ctx.close();
}
// Register desktop
{
  const { ctx, p, errors } = await page({ viewport: { width: 1440, height: 900 } });
  await p.goto(`${BASE}/register`);
  await p.waitForTimeout(800);
  await p.screenshot({ path: `${OUT}/register-desktop.png` });
  await p.getByRole("button", { name: "Daftar" }).click();
  check("register validasi nama", await p.getByText("Nama wajib diisi").isVisible());
  check("register tanpa console error", errors.length === 0, errors.join(" | "));
  await ctx.close();
}
await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
