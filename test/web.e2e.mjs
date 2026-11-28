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

  expect(await page.evaluate(() => !!window.webrobotView && !!document.querySelector("#view canvas")), "the 3D view is up (WebGL)");
  const term = () => page.textContent("#term");
  const idle = () => page.waitForFunction(() => !document.getElementById("runLesson").disabled, null, { timeout: 180_000 });
  const lesson = async (k) => { await page.click(`#lessonTabs button[data-k="${k}"]`); await page.waitForTimeout(200); };
  const sim = () => page.evaluate(() => [...window.h3.port.servos.values()].map((s) => ({ pos: Math.round(s.pos), torque: s.mem[40] })));

  // lesson 1, edited, and double-clicked: one program only (two on one serial line read each other's replies)
  await lesson(0);
  await page.evaluate(() => { const e = document.getElementById("editor"); e.value += '\nprint("EDITED_OK")\n'; e.dispatchEvent(new Event("input")); });
  await page.evaluate(() => { const b = document.getElementById("runLesson"); b.click(); b.click(); });
  await idle();
  let t = await term();
  expect((t.match(/\$ python3 01_hello_servo\.py/g) || []).length === 1, "a double click runs the lesson once");
  expect(/모델 = .* = 777/.test(t) && /대답한 모터 ID: \[1, 2, 3, 4, 5, 6\]/.test(t), "lesson 1: hand-made packets find six STS3215 servos");
  expect(/EDITED_OK/.test(t) && /수정한 코드/.test(t), "the edited code is what runs");

  // hand-guiding: torque is off, a slider moves the simulated joint, and the 3D tip follows
  const tip0 = await page.evaluate(() => window.webrobotView.state.tip);
  await page.evaluate(() => { const s = document.querySelector('#joints input[data-id="1"]'); s.value = 2700; s.dispatchEvent(new Event("input")); });
  await page.waitForTimeout(800);
  const tip1 = await page.evaluate(() => window.webrobotView.state.tip);
  expect((await sim())[0].pos === 2700 && Math.hypot(tip1.x - tip0.x, tip1.y - tip0.y) > 3, `a slider moves the joint and the 3D arm (tip ${tip0.y.toFixed(1)} -> ${tip1.y.toFixed(1)} cm)`);
  await page.evaluate(() => { const s = document.querySelector('#joints input[data-id="1"]'); s.value = 2048; s.dispatchEvent(new Event("input")); });

  // lesson 5: draw a heart with IK; the tip's trail is in the 3D view
  await page.click("#clearTrail");
  await lesson(4); await page.click("#runLesson"); await idle();
  t = await term();
  const trail = await page.evaluate(() => window.webrobotView.state.trail);
  expect(/완성/.test(t) && trail > 60, `lesson 5: the heart is drawn (trail of ${trail} points)`);
  mkdirSync("work", { recursive: true });
  await page.screenshot({ path: "work/web-e2e-heart.png" });

  // lesson 6: pick and place; the cube must end on the target pad
  await lesson(5); await page.click("#runLesson"); await idle();
  await page.waitForTimeout(1000);
  const cube = await page.evaluate(() => window.webrobotView.state.cube);
  log(`cube at x ${cube.x.toFixed(1)} y ${cube.y.toFixed(1)} z ${cube.z.toFixed(1)} cm, on target ${cube.onTarget}`);
  expect(/완료/.test(await term()) && cube.onTarget, "lesson 6: the cube is carried to the target pad");
  await page.screenshot({ path: "work/web-e2e-pick.png" });

  // ■ 정지 during lesson 4: Python gets SIGINT, `with Arm()` parks the arm and releases torque
  await lesson(3); await page.click("#runLesson");
  await page.waitForFunction(() => /\[ 3\/\d+\]/.test(document.getElementById("term").textContent), null, { timeout: 60_000 });
  await page.click("#stopLesson"); await idle();
  t = await term();
  const after = await sim();
  expect(/KeyboardInterrupt/.test(t) && after.every((s) => !s.torque) && after.slice(0, 4).every((s) => Math.abs(s.pos - 2048) < 25),
    `■ 정지: interrupted, arm parked and torque off (${after.map((s) => s.pos).join(" ")})`);

  // lesson 8: LeRobot (prebuilt image only)
  if (/WebRobot 이미지/.test(await term())) {
    await lesson(7); await page.click("#runLesson"); await idle();
    const lr = (await term()).match(/LEROBOT_OK sync_read (\d+)\/(\d+).*/);
    log(`08_lerobot.py: ${lr?.[0]}`);
    expect(lr && lr[1] === lr[2], "lesson 8: LeRobot SerialMotorsBus reads all six motors");
  } else log("no prebuilt image: lesson 8 skipped");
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
