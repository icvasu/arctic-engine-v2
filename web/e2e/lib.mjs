import { chromium } from "playwright-core";
export const C = "http://localhost:5183";
export const S = "http://localhost:5184";
export async function open(w = 1440, h = 900) {
  const b = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  const ctx = await b.newContext({ viewport: { width: w, height: h }, permissions: ["microphone"] });
  const p = await ctx.newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(String(e)));
  p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  p.on("response", (r) => r.status() >= 500 && errs.push(`${r.status()} ${r.url()}`));
  return { b, p, errs, shot: (n) => p.screenshot({ path: `e2e/shots/${n}.png`, fullPage: true }) };
}
export async function contributorLogin(p, email) {
  await p.goto(`${C}/login`);
  await p.getByRole("button", { name: /email/i }).first().click();
  await p.getByPlaceholder("you@example.com").fill(email);
  await p.locator("form button.st-btn-primary").click();
  await p.waitForTimeout(500);
  await p.keyboard.type("000000");
  await p.waitForURL(/home|explore|jobs/);
}
export async function consoleLogin(p, email) {
  await p.goto(`${S}/admin/login`);
  await p.getByLabel("Work email").fill(email);
  await p.getByLabel("Password").fill("arctic-demo-2026");
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await p.waitForURL((u) => !u.pathname.startsWith("/admin/login"));
  await p.waitForLoadState("networkidle");
}
