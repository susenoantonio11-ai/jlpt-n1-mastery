// Smoke test end to end terhadap deployment (lokal atau live).
// Pemakaian: BASE_URL=https://domain-anda node e2e/production-smoke.mjs
// Membuat satu akun uji baru (email acak @example.com) lalu menguji register, dashboard, navigasi,
// logout, login ulang, dan proteksi akses langsung. Tidak menghapus data apa pun.
import { chromium } from "playwright";

const B = (process.env.BASE_URL || "https://localhost").replace(/\/$/, "");
const email = `smoke-${Date.now()}@example.com`;
const password = "SmokeTest-" + Math.random().toString(36).slice(2, 10) + "A1!";
const results = [];
const ok = (name, pass, info = "") => { results.push({ name, pass, info }); console.log(pass ? "PASS" : "FAIL", name, info); };

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const ctx = await browser.newContext({ ignoreHTTPSErrors: !!process.env.INSECURE, locale: "id-ID" });
const page = await ctx.newPage();
const consoleErrors = [];
const httpErrors = [];
page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
page.on("pageerror", (e) => consoleErrors.push(String(e)));
page.on("response", (r) => r.status() >= 500 && httpErrors.push(`${r.status()} ${r.url()}`));

try {
  const res = await page.goto(`${B}/`, { waitUntil: "networkidle", timeout: 90_000 });
  ok("homepage dimuat", !!res && res.status() < 400 && page.url().includes("/login"), page.url());

  const health = await page.request.get(`${B}/api/v1/health`);
  const h = await health.json().catch(() => ({}));
  ok("health API + database", health.status() === 200 && h.database === "ok", JSON.stringify(h));

  await page.goto(`${B}/register`);
  await page.fill("#display_name", "Smoke Test");
  await page.fill("#email", email);
  await page.fill("#password", password);
  await page.click("button[type=submit]");
  await page.waitForURL("**/dashboard", { timeout: 30_000 });
  await page.waitForSelector("h1", { timeout: 15_000 });
  ok("registrasi lalu masuk dashboard", page.url().endsWith("/dashboard"));

  const cookies = await ctx.cookies();
  const access = cookies.find((c) => c.name === "jlpt_access");
  ok("cookie sesi httpOnly + Secure", !!access && access.httpOnly && (access.secure || B.startsWith("http://")),
     access ? `httpOnly=${access.httpOnly} secure=${access.secure} sameSite=${access.sameSite}` : "tidak ada");

  for (const path of ["/questions", "/practice", "/analytics", "/settings"]) {
    const r = await page.goto(`${B}${path}`, { waitUntil: "networkidle" });
    ok(`halaman ${path}`, !!r && r.status() < 400 && page.url().endsWith(path));
  }

  await page.goto(`${B}/dashboard`, { waitUntil: "networkidle" });
  await page.click("button[aria-label='Menu akun']:visible");
  await page.click("text=Keluar");
  await page.waitForURL("**/login", { timeout: 15_000 });
  ok("logout", page.url().includes("/login"));
  const after = await page.request.get(`${B}/api/v1/auth/session`);
  ok("sesi tidak berlaku setelah logout", after.status() === 401, String(after.status()));

  await page.fill("#email", email);
  await page.fill("#password", password);
  await page.click("button[type=submit]");
  await page.waitForURL("**/dashboard", { timeout: 30_000 });
  ok("login ulang", page.url().endsWith("/dashboard"));

  const wrong = await page.request.post(`${B}/api/v1/auth/login`, {
    data: { email, password: "salah-sekali-123" }, headers: { Origin: B },
  });
  ok("password salah ditolak", wrong.status() === 401, String(wrong.status()));
} catch (e) {
  ok("eksekusi skenario", false, String(e).split("\n")[0]);
} finally {
  ok("tanpa error console browser", consoleErrors.length === 0, consoleErrors.slice(0, 3).join(" | "));
  ok("tanpa HTTP 5xx", httpErrors.length === 0, httpErrors.slice(0, 3).join(" | "));
  await browser.close();
}
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} lulus. Akun uji: ${email}`);
process.exit(failed ? 1 : 0);
