// Step 4 end to end in a real (headless) Chromium: the page boots Debian in unkernel over the default Wisp proxy,
// installs the packages, bridges the simulated SO-101 as /dev/ttyACM0, and runs the two Python programs.
// Web Serial itself needs a person to pick a device, so this test uses the simulator; everything else is the page.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

// WEBROBOT_URL: test a deployed copy (GitHub Pages) instead of the local dev server.
const PORT = 8091;
const BASE = process.env.WEBROBOT_URL || `http://localhost:${PORT}/`;
const server = process.env.WEBROBOT_URL ? null
  : spawn(process.execPath, ["server.mjs"], { env: { ...process.env, PORT }, stdio: ["ignore", "pipe", "inherit"] });
if (server) await new Promise((r) => server.stdout.once("data", r));
const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

const browser = await chromium.launch({ args: ["--enable-features=WebAssemblyJSPromiseIntegration"] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
page.on("pageerror", (e) => log(`pageerror: ${e.message}`));
page.on("console", (m) => { if (m.type() === "error") log(`console: ${m.text().slice(0, 200)}`); });

let ok = true;
const expect = (cond, what) => { log(`${cond ? "ok  " : "FAIL"} ${what}`); ok &&= !!cond; };
try {
  await page.goto(BASE);
  // static hosts (GitHub Pages) send no COOP/COEP: one guest CPU on the page's thread does not need isolation
  log(`${BASE} cross-origin isolated: ${await page.evaluate(() => crossOriginIsolated)}`);
  expect(await page.evaluate(() => typeof WebAssembly.Suspending === "function"), "JSPI present");
  await page.selectOption("#source", "sim");
  const t0 = Date.now();
  await page.click("#boot");
  await page.waitForFunction(() => /준비 완료|오류/.test(document.getElementById("state").textContent), null, { timeout: 15 * 60_000 });
  const st = await page.textContent("#state");
  log(`boot + setup + bridge: ${((Date.now() - t0) / 1000).toFixed(1)} s, state "${st}"`);
  expect(st === "준비 완료", "page reached the ready state");
  const steps = await page.$$eval("#steps li", (lis) => lis.map((li) => `${li.className}:${li.textContent.replace(/\s+/g, " ").trim()}`));
  log(`progress: ${steps.join(" | ")} — ${await page.textContent("#ptitle")}, ${await page.textContent("#ptotal")}`);
  expect(steps.length === 6 && steps.every((s) => s.startsWith("done:")), "all six progress steps are marked done");
  expect(!(await page.textContent("#term")).includes("@@step"), "step marks are not shown in the terminal");

  // a double click must start one program only: two on one serial line read each other's replies
  await page.evaluate(() => { const b = document.getElementById("check"); b.click(); b.click(); });
  await page.waitForFunction(() => /sync_read_ok/.test(document.getElementById("term").textContent), null, { timeout: 120_000 });
  await page.waitForFunction(() => !document.getElementById("check").disabled, null, { timeout: 30_000 });
  const term1 = await page.textContent("#term");
  expect((term1.match(/\$ python3 \/work\/so101_check\.py/g) || []).length === 1, "a double click runs so101_check.py once");
  const json = JSON.parse(term1.match(/\{"port".*\}/)[0]);
  log(`so101_check.py: ${JSON.stringify(json)}`);
  expect(Object.keys(json.found).length === 6 && JSON.stringify(json.after) === JSON.stringify(json.goals), "six servos found and moved to their goals");

  await page.click("#wave");
  await page.waitForFunction(() => /loop: \d+ steps/.test(document.getElementById("term").textContent), null, { timeout: 120_000 });
  const term2 = await page.textContent("#term");
  log(`wave.py: ${term2.match(/loop: .*/)[0]}`);
  const joints = await page.$$eval("#joints td.v:nth-child(3)", (tds) => tds.map((t) => Number(t.textContent)));
  log(`arm drawing reads joints from the tap: ${joints}`);
  expect(joints.some((p) => p !== 2048), "the drawing follows the arm (fed by the traffic tap)");

  if (!(await page.isDisabled("#lerobot"))) {   // the prebuilt image: LeRobot's own motor bus
    await page.click("#lerobot");
    await page.waitForFunction(() => /LEROBOT_OK sync_read \d+|Error/.test(document.getElementById("term").textContent), null, { timeout: 120_000 });
    const lr = (await page.textContent("#term")).match(/LEROBOT_OK sync_read (\d+)\/(\d+).*/);
    log(`lerobot_bus.py: ${lr?.[0]}`);
    expect(lr && lr[1] === lr[2], "LeRobot SerialMotorsBus reads all six motors");
  } else log("no prebuilt image: LeRobot step skipped");
  mkdirSync("work", { recursive: true });
  await page.screenshot({ path: "work/web-e2e.png" });
  log("screenshot: work/web-e2e.png");
} catch (e) {
  ok = false; log(`error: ${e.message}`);
  await page.screenshot({ path: "work/web-e2e-error.png" }).catch(() => {});
  console.log((await page.textContent("#term").catch(() => "")).slice(-1500));
} finally {
  await browser.close(); server?.kill();
}
log(ok ? "PASS" : "FAIL");
process.exit(ok ? 0 : 1);
