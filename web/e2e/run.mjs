// End-to-end journey across all four roles, in a real (headless) browser, against the local stack.
// Run on a fresh seed:  make e2e   (or: cd api && uv run python -m app.seed --reset; node web/e2e/run.mjs)
// Screenshots of every step land in web/e2e/shots/. Exits non-zero on the first broken step.

import assert from "node:assert/strict";
import { C, S, consoleLogin, contributorLogin, open } from "./lib.mjs";

const { b, p, errs, shot } = await open(1440, 960);
const step = async (name, fn) => {
  process.stdout.write(`• ${name} … `);
  await fn();
  assert.deepEqual(errs, [], `browser errors during "${name}"`);
  console.log("ok");
};
const jobId = (title) => p.evaluate(async (t) => (await (await fetch("/v1/explore")).json()).items.find((c) => c.job.title.includes(t)).job.id, title);

// ── Contributor (public app) ────────────────────────────────────────────────
await step("Explore is public and hides test jobs", async () => {
  await p.goto(`${C}/explore`);
  await p.getByText("Hindi call-centre transcription").waitFor();
  assert.equal(await p.getByText("[TEST]").count(), 0);
  await shot("01-explore");
});

await step("OTP sign-in lands on Home with one next step", async () => {
  await contributorLogin(p, "sana@gmail.com");
  await p.getByText("Next step").waitFor();
  await shot("02-home");
});

await step("Application is prefilled from the profile", async () => {
  await p.goto(`${C}/jobs/${await jobId("call-centre")}`);
  assert.equal(await p.getByLabel("Full name").inputValue(), "Sana Qureshi");
  await p.getByLabel("City").fill("Lucknow");
  await p.getByRole("button", { name: /test my microphone/i }).click();
  await p.getByText("Sounds good").waitFor({ timeout: 8000 });
  await p.getByRole("checkbox").first().check();
  await shot("03-application");
  await p.getByRole("button", { name: /submit application/i }).click();
});

await step("Assessment auto-grades and passes", async () => {
  await p.getByRole("button", { name: "Type it as [filler]" }).click();
  await p.getByPlaceholder("Type what you hear…").fill("this is a sample audio file");
  for (const dim of ["Naturalness", "Pronunciation", "Pacing", "Audio quality"])
    await p.locator(".st-row-between", { hasText: dim }).getByRole("button", { name: "4", exact: true }).click();
  await shot("04-assessment");
  await p.getByRole("button", { name: /submit test/i }).click();
  await p.getByText(/You passed with/).waitFor();
  await p.getByRole("button", { name: /continue/i }).click();
});

await step("Offer needs UPI, then the job is active", async () => {
  await p.getByPlaceholder("name@bank").fill("sana@okhdfc");
  await shot("05-offer");
  await p.getByRole("button", { name: /accept offer/i }).click();
  await p.getByRole("button", { name: /start next task/i }).click();
  await p.waitForURL(/\/tasks\//);
});

await step("Task: mark a segment, transcribe, self-check, submit, next task opens", async () => {
  const seek = (t) => p.evaluate((t) => { const a = document.querySelector("audio"); a.currentTime = t; a.dispatchEvent(new Event("timeupdate")); }, t);
  await p.getByRole("button", { name: /mark segment start/i }).waitFor();
  await seek(0.5);
  await p.getByRole("button", { name: /mark segment start/i }).click();
  await seek(3.2);
  await p.getByRole("button", { name: /close segment/i }).click();
  await p.getByPlaceholder("Transcript").first().fill("नमस्ते, मैं आपकी कैसे मदद कर सकती हूँ?");
  await p.getByRole("button", { name: "Some noise" }).click();
  await p.getByText(/Saved/).waitFor();
  await shot("06-task");
  const first = p.url();
  await p.getByRole("button", { name: /^submit/i }).click();
  for (const cb of await p.locator(".st-modal input[type=checkbox]").all()) await cb.check();
  await p.locator(".st-modal .st-btn-primary").click();
  await p.waitForURL((u) => u.href !== first && u.pathname.startsWith("/tasks/"));
});

// ── QC (external) → Reviewer (internal) → Admin pays ─────────────────────────
const review = async (email, file) => {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 960 } });
  const q = await ctx.newPage();
  q.on("pageerror", (e) => errs.push(String(e)));
  await consoleLogin(q, email);
  await q.goto(`${S}/qc`);
  await q.getByRole("button", { name: /start reviewing/i }).click();
  await q.getByRole("heading", { name: "Decision" }).waitFor();
  assert.ok(await q.getByText("Contributor hidden (blind review)").count(), "blind review");
  await q.screenshot({ path: `e2e/shots/${file}.png`, fullPage: true });
  await q.keyboard.press("1");
  await q.waitForURL((u) => u.pathname === "/qc" || u.pathname.startsWith("/qc/att_"));
  await ctx.close();
};
await step("External QC accepts via the leased review stream", () => review("meera@vendor.qc", "07-qc"));
await step("Internal reviewer accepts the second layer", () => review("kabir@arctic.ai", "08-reviewer"));

await step("Admin sees the payout with names, then pays", async () => {
  await consoleLogin(p, "aditi@arctic.ai");
  await p.goto(`${S}/payouts`);
  await p.getByText("Arjun Nair").first().waitFor();
  await shot("09-payouts");
  await p.getByRole("button", { name: /pay \d+ shown/i }).click();
  await p.getByText(/payouts sent/).waitFor();
});

// ── Manager builds a new job from templates ─────────────────────────────────
await step("Manager: wizard → templates → builder (drag) → go-live gate → publish → import → live", async () => {
  await consoleLogin(p, "rohan@arctic.ai");
  await p.goto(`${S}/projects`);
  await p.getByRole("link", { name: "Atlas Egocentric" }).click();
  await p.getByRole("button", { name: /new job/i }).click();
  await p.getByLabel("Job title").fill("Workshop tool-use segmentation");
  await p.getByLabel("Language").selectOption("en");
  await p.getByLabel("Pay (₹)").fill("14");
  await p.getByRole("button", { name: /continue/i }).click();
  await p.getByRole("button", { name: /Video & Physical AI/ }).click();
  await p.getByRole("button", { name: /Egocentric Action Labelling/ }).click();
  await shot("10-templates");
  await p.getByRole("button", { name: /continue/i }).click();
  await p.getByLabel("One-line pitch").fill("Mark every hand action in short first-person workshop clips.");
  await p.locator(".st-modal textarea").nth(0).fill("Watch 30-second head-camera clips and mark each tool action.");
  await p.locator(".st-modal textarea").nth(1).fill("Detail-oriented people with a laptop.");
  await p.getByRole("button", { name: /continue/i }).click();
  await p.getByRole("button", { name: /create job/i }).click();
  await p.waitForURL(/\/assessment$/);
  await p.locator(".st-blk").first().waitFor();
  // Real pointer drag (dnd-kit): palette "Video clip" → after the first block.
  const s = await p.locator('[aria-label="Add Video clip"]').boundingBox();
  const d = await p.locator(".st-blk").first().boundingBox();
  await p.mouse.move(s.x + 20, s.y + 10);
  await p.mouse.down();
  for (let i = 1; i <= 12; i++) await p.mouse.move(s.x + 20 + ((d.x + 200 - s.x - 20) * i) / 12, s.y + 10 + ((d.y + d.height - 8 - s.y - 10) * i) / 12);
  await p.mouse.up();
  assert.match((await p.locator(".st-blk .st-blk-bar").allInnerTexts())[1], /Video clip/);
  await p.getByText("All changes saved").waitFor();
  await shot("11-builder");
  // Going live early is refused by the server with the unmet checks.
  await p.getByRole("button", { name: "Go live" }).click();
  await p.getByText("Job cannot go live yet").waitFor();
  errs.length = 0; // that 422 is the point of this check
  const id = p.url().split("/jobs/")[1].split("/")[0];
  for (const kind of ["assessment", "task"]) {
    await p.goto(`${S}/jobs/${id}/${kind}`);
    await p.getByText("All changes saved").waitFor();
    await p.getByRole("button", { name: "Publish" }).click();
    await p.getByText(/Published · v1/).waitFor();
  }
  await p.goto(`${S}/jobs/${id}/data`);
  await p.locator("textarea").fill(Array.from({ length: 5 }, (_, i) => JSON.stringify({ video_url: "/samples/opossum_snow.mp4", params: { camera: "head" }, clip: i })).join("\n"));
  await p.getByRole("button", { name: /import 5/i }).click();
  await p.getByText("5 items imported").waitFor();
  await p.goto(`${S}/jobs/${id}/overview`);
  await p.getByRole("button", { name: "Go live" }).click();
  await p.getByText("Job is live on Explore").waitFor();
  await shot("12-live");
});

await step("New job is on the public Explore (phone width)", async () => {
  const m = await (await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true })).newPage();
  await m.goto(`${C}/explore`);
  await m.getByText("Workshop tool-use segmentation").waitFor();
  await m.screenshot({ path: "e2e/shots/13-explore-mobile.png", fullPage: true });
});

await b.close();
console.log("\nAll journeys passed. Screenshots: web/e2e/shots/");
