// The page end to end in a real (headless) Chromium, as a student uses it: open a lesson and press ▶ (that boots
// Linux and connects the simulated SO-101 first), edit and run, make a file with an error and follow the link to
// the line, resize the panels, hand-guide the arm, draw with IK, pick and place, stop a running lesson, LeRobot.
// Web Serial needs a person to pick a device, so the test uses the simulator; everything else is the page.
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
mkdirSync("work", { recursive: true });

// WebGPU on SwiftShader (the CPU): headless Chromium has no GPU, lesson 10 needs one. Without ANGLE on SwiftShader
// too, unkernel's WebGPU canvas check destroys the device, and every Vulkan program in the guest loses it.
const browser = await chromium.launch({ args: ["--enable-features=WebAssemblyJSPromiseIntegration,Vulkan", "--enable-unsafe-webgpu",
  "--use-webgpu-adapter=swiftshader", "--use-angle=swiftshader"] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on("pageerror", (e) => log(`pageerror: ${e.message}`));
page.on("console", (m) => { if (m.type() === "error") log(`console: ${m.text().slice(0, 200)}`); });
page.on("dialog", (d) => d.accept());          // confirm() for delete

let ok = true;
const expect = (cond, what) => { log(`${cond ? "ok  " : "FAIL"} ${what}`); ok &&= !!cond; };
const term = () => page.textContent("#term");
const idle = () => page.waitForFunction(() => document.getElementById("stopFile").disabled && !document.getElementById("runFile").disabled, null, { timeout: 15 * 60_000 });
const open = (path) => page.click(`#files .file[data-path="${path}"]`);
const runCount = async (path) => ((await term()).match(new RegExp(`\\$ python3 ${path.replace(/[./]/g, "\\$&")}`, "g")) || []).length;
const setCode = (text) => page.evaluate((t) => { const v = window.webrobotEditor.view; v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: t } }); }, text);
const sim = () => page.evaluate(() => [...window.h3.port.servos.values()].map((s) => ({ pos: Math.round(s.pos), torque: s.mem[40] })));
const L = (n) => ({ 1: "01_hello_servo.py", 4: "04_hello_wave.py", 5: "05_draw_shape.py", 6: "06_pick_and_place.py", 8: "08_lerobot.py", 10: "10_gpu_brain.py" })[n];

try {
  // the landing page: the 3D arm follows the pointer and touches a ball the click drops; links go to the app
  await page.goto(BASE);
  await page.waitForFunction(() => window.webrobotLanding, null, { timeout: 30000 });
  const stage = await page.locator("#stage").boundingBox();
  await page.mouse.move(stage.x + stage.width * 0.45, stage.y + stage.height * 0.45);
  await page.mouse.click(stage.x + stage.width * 0.5, stage.y + stage.height * 0.4);
  await page.waitForFunction(() => window.webrobotLanding.hits >= 1, null, { timeout: 15000 }).catch(() => {});
  const landing = await page.evaluate(() => ({ hits: window.webrobotLanding.hits, lessons: document.querySelectorAll("#path .lesson").length,
    cta: [...document.querySelectorAll("a.btn.primary")].every((a) => a.getAttribute("href") === "app.html"), h1: document.querySelector("h1").textContent }));
  await page.screenshot({ path: "work/landing.png" });
  expect(landing.hits >= 1 && landing.lessons === 15 && landing.cta && /로봇은 진짜/.test(landing.h1),
    `landing page: the arm touched the clicked ball (${landing.hits}), ${landing.lessons} lessons listed, buttons open the app`);

  // the student guide: a quiz earns a badge, a packet gets its reply, the level switch changes the text
  await page.goto(new URL("learn.html", BASE).href);
  await page.locator('.quiz[data-stage="1"] .q').nth(0).locator("button").nth(2).click();
  await page.locator('.quiz[data-stage="1"] .q').nth(1).locator("button").nth(3).click();
  await page.click("#p-send"); await page.waitForTimeout(2300);
  await page.click('.levels button[data-l="3"]');
  const learn = await page.evaluate(() => ({ badges: document.getElementById("badgeCount").textContent, reply: document.getElementById("p-reply").textContent,
    l3: getComputedStyle(document.querySelector("#s4 .lv.l3")).display }));
  expect(learn.badges === "1" && /여기 있어요/.test(learn.reply) && learn.l3 === "block",
    `student guide: a quiz badge (${learn.badges}), the motor replies, the level switch shows the high-school text`);

  await page.goto(new URL("app.html", BASE).href);
  log(`${BASE} cross-origin isolated: ${await page.evaluate(() => crossOriginIsolated)}`);
  expect(await page.evaluate(() => typeof WebAssembly.Suspending === "function"), "JSPI present");

  // before booting: welcome, explorer, editor with Python highlighting
  await page.waitForSelector(".cm-editor .cm-line", { state: "attached" });     // the code is closed at first
  expect(!(await page.isVisible("#editor")) && !(await page.isVisible("#line")) && await page.isVisible("#runFile") && await page.isVisible("#lessonCard"),
    "first view: the lesson and ▶ are shown; the code and the command line are closed");
  const files = await page.$$eval("#files .file[data-path]", (els) => els.map((e) => e.dataset.path));
  expect(files.filter((p) => p.startsWith("lessons/")).length === 19 && files.includes("my/hello.py"), `explorer: 15 lessons + so101.py + gpu.py + policy.py + jobkit.py + my/hello.py (${files.length} files)`);
  const colors = await page.$$eval(".cm-content span", (s) => new Set(s.map((e) => getComputedStyle(e).color)).size);
  expect(colors >= 4, `the editor highlights Python (${colors} token colours)`);
  expect(await page.isVisible("#welcome"), "a welcome card explains the steps before starting");

  // one click: ▶ on lesson 1 boots Linux, connects the simulator, and runs the lesson
  const t0 = Date.now();
  await page.click("#runFile");
  await idle();
  log(`▶ before booting: boot + run in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  let t = await term();
  expect(/모델 = .* = 777/.test(t) && /대답한 모터 ID: \[1, 2, 3, 4, 5, 6\]/.test(t), "▶ boots, connects, and lesson 1 finds six STS3215 servos");
  if (!/모델 = .* = 777/.test(t)) log(`terminal: ${t.slice(-900)}`);
  const steps = await page.$$eval("#steps li", (lis) => lis.map((li) => li.className));
  expect(steps.length === 6 && steps.every((s) => s === "done") && !t.includes("@@step"), "boot progress: six steps done, no step marks in the terminal");
  expect(/✓ 01_hello_servo\.py · 성공/.test(await page.textContent("#sbRun")), "status bar: last run succeeded");
  expect(await page.$eval('#files .file[data-path="lessons/01_hello_servo.py"]', (e) => e.classList.contains("done")), "explorer marks lesson 1 done");

  // edit, then a double click: the edited code runs, once
  const before = await runCount(`lessons/${L(1)}`);
  await page.evaluate(() => { const v = window.webrobotEditor.view; v.dispatch({ changes: { from: v.state.doc.length, insert: '\nprint("EDITED_OK")\n' } }); });
  await page.evaluate(() => { const b = document.getElementById("runFile"); b.click(); b.click(); });
  await page.waitForTimeout(300); await idle();
  t = await term();
  expect(await runCount(`lessons/${L(1)}`) === before + 1, "a double click runs the file once");
  expect(/EDITED_OK/.test(t) && /수정한 코드/.test(t), "the edited code is what runs");
  await page.click("#codeToggle");
  expect(await page.isVisible('.tab.active .dot') && !(await page.isDisabled("#resetFile")), "an edited lesson is marked, and can be reset");
  await page.click("#resetFile"); await page.waitForTimeout(200);
  expect(!(await page.evaluate(() => window.webrobotEditor.text.includes("EDITED_OK"))), "↺ 원래대로 restores the lesson");
  // the code full screen: only the editor and the result; Esc brings the rest back
  const ew0 = await page.$eval("#editor", (e) => e.getBoundingClientRect().width);
  await page.click("#codeFull"); await page.waitForTimeout(200);
  const ew1 = await page.$eval("#editor", (e) => e.getBoundingClientRect().width);
  const fullHides = !(await page.isVisible("#explorer")) && !(await page.isVisible("#simPanel")) && await page.isVisible("#runFile") && await page.isVisible("#term");
  await page.keyboard.press("Escape"); await page.waitForTimeout(200);
  expect(ew1 - ew0 > 300 && fullHides && await page.isVisible("#explorer"), `code full screen: editor ${Math.round(ew0)} -> ${Math.round(ew1)} px, ▶ and the result stay, Esc restores`);
  await page.click("#codeToggle");                 // closed again: the error below must open it by itself

  // a new file with an error: the traceback links to the line, the editor marks it
  await page.click("#newFile");
  await page.fill("#nameInput", "err_test");
  await page.click("#nameOk");
  await page.waitForSelector('#files .file[data-path="my/err_test.py"]');
  await setCode('from so101 import Arm\nprint("start")\nx = 1\nprint(undefined_name)\n');
  await page.keyboard.press("F5");
  await idle();
  expect(await page.isVisible("#term a.err") && /오류 위치: my\/err_test\.py 4/.test(await term()), "an error links to my/err_test.py line 4");
  expect(await page.isVisible(".cm-errorLine") && /오류/.test(await page.textContent("#sbRun")), "an error opens the code at the marked line; the status bar says error");
  await page.click("#codeToggle");
  await page.hover('#files .file[data-path="my/err_test.py"]');
  await page.click('#files .file[data-path="my/err_test.py"] [data-act="delete"]');
  await page.waitForTimeout(300);
  expect(!(await page.$('#files .file[data-path="my/err_test.py"]')), "the file is deleted");

  // the 3D view: small by default, ⤢ makes it big, ✕ folds it away and 🤖 brings it back
  const w0 = (await page.$eval("#simPanel", (e) => e.getBoundingClientRect().width));
  await page.click("#viewBig"); await page.waitForTimeout(300);
  const w1 = (await page.$eval("#simPanel", (e) => e.getBoundingClientRect().width));
  await page.click("#viewBig"); await page.click("#viewHide"); await page.waitForTimeout(200);
  const folded = !(await page.isVisible("#simPanel")) && await page.isVisible("#viewShow");
  await page.click("#viewShow"); await page.waitForTimeout(300);
  expect(w1 - w0 > 200 && folded && await page.isVisible("#simPanel"), `the 3D view: small ${Math.round(w0)} px, big ${Math.round(w1)} px, folds away and comes back`);
  await page.click("#jointsBox summary");          // the joint table is closed by default

  // hand-guiding: torque is off, a slider moves the simulated joint, and the 3D tip follows
  expect(await page.evaluate(() => !!window.webrobotView && !!document.querySelector("#view canvas")), "the 3D view is up (WebGL)");
  const tip0 = await page.evaluate(() => window.webrobotView.state.tip);
  await page.evaluate(() => { const s = document.querySelector('#joints input[data-id="1"]'); s.value = 2700; s.dispatchEvent(new Event("input")); });
  await page.waitForTimeout(800);
  const tip1 = await page.evaluate(() => window.webrobotView.state.tip);
  expect((await sim())[0].pos === 2700 && Math.hypot(tip1.x - tip0.x, tip1.y - tip0.y) > 3, `a slider moves the joint and the 3D arm (tip y ${tip0.y.toFixed(1)} -> ${tip1.y.toFixed(1)} cm)`);
  await page.evaluate(() => { const s = document.querySelector('#joints input[data-id="1"]'); s.value = 2048; s.dispatchEvent(new Event("input")); });

  // lesson 5: draw a heart with IK; the tip's trail is in the 3D view
  await open(`lessons/${L(5)}`); await page.click("#runFile"); await idle();
  const trail = await page.evaluate(() => window.webrobotView.state.trail);
  expect(/완성/.test(await term()) && trail > 60, `lesson 5: the heart is drawn (trail of ${trail} points)`);
  await page.screenshot({ path: "work/web-e2e-heart.png" });

  // lesson 6: pick and place; the cube must end on the target pad
  await open(`lessons/${L(6)}`); await page.click("#runFile"); await idle();
  await page.waitForTimeout(1000);
  const cube = await page.evaluate(() => window.webrobotView.state.cube);
  log(`cube at x ${cube.x.toFixed(1)} y ${cube.y.toFixed(1)} z ${cube.z.toFixed(1)} cm, on target ${cube.onTarget}`);
  expect(/완료/.test(await term()) && cube.onTarget, "lesson 6: the cube is carried to the target pad");

  // lesson 9: the show. @@view lines steer the 3D view (rainbow trail, cube reset) and stay out of the terminal
  await open("lessons/09_robot_show.py"); await page.click("#runFile");
  await page.waitForFunction(() => /ACT 3/.test(document.getElementById("term").textContent), null, { timeout: 120_000 });
  await idle();
  await page.screenshot({ path: "work/web-e2e-show.png" });
  t = await term();
  const show = await page.evaluate(() => window.webrobotView.state);
  log(`show: ${t.match(/공연 시간.*\n.*보낸 명령.*/)?.[0].replace(/\s+/g, " ")} · trail ${show.trail} · cube on target ${show.cube.onTarget}`);
  expect(/T H E {4}E N D/.test(t) && !/@@view/.test(t) && show.cube.onTarget, "lesson 9: the show runs to the end, the cube lands on the pad, no @@view lines shown");
  expect(show.trail > 100, `lesson 9: the rainbow spiral and flower stay in the 3D view to the end (${show.trail} points)`);
  expect(/✓ 09_robot_show\.py · 성공/.test(await page.textContent("#sbRun")), "status bar: the show succeeded");

  // ■ during lesson 4 (Shift+F5): Python gets SIGINT, `with Arm()` parks the arm and releases torque
  await open(`lessons/${L(4)}`); await page.click("#runFile");
  await page.waitForFunction(() => /\[ 3\/\d+\]/.test(document.getElementById("term").textContent), null, { timeout: 60_000 });
  await page.keyboard.press("Shift+F5"); await idle();
  const after = await sim();
  expect(/멈췄어요 \(정지 버튼\)/.test(await term()) && after.every((s) => !s.torque) && after.slice(0, 4).every((s) => Math.abs(s.pos - 2048) < 25),
    `Shift+F5 stops: arm parked and torque off (${after.map((s) => s.pos).join(" ")})`);
  expect(/정지함/.test(await page.textContent("#sbRun")), "status bar: stopped");

  // the terminal: a command in ~/ws, then ↑ brings it back
  await page.click("#cmdToggle");
  await page.fill("#line", "ls lessons | head -3"); await page.press("#line", "Enter"); await idle();
  await page.click("#line"); await page.press("#line", "ArrowUp");
  expect(/01_hello_servo\.py/.test(await term()) && (await page.inputValue("#line")) === "ls lessons | head -3", "terminal runs in ~/ws and keeps a history");

  // lesson 8: LeRobot (prebuilt image only)
  if (/WebRobot 이미지/.test(await term())) {
    await open(`lessons/${L(8)}`); await page.click("#runFile"); await idle();
    const lr = (await term()).match(/LEROBOT_OK sync_read (\d+)\/(\d+).*/);
    log(`08_lerobot.py: ${lr?.[0]}`);
    expect(lr && lr[1] === lr[2], "lesson 8: LeRobot SerialMotorsBus reads all six motors");
  } else log("no prebuilt image: lesson 8 skipped");

  // lesson 10: the GPU. Chromium's WebGPU (SwiftShader here) is a Vulkan device in the guest. Two timed rounds of
  // touching balls: the numpy brain, then the GPU brain, which finds the same poses and touches more balls
  if (/WebRobot 이미지/.test(await term())) {
    await open(`lessons/${L(10)}`); await page.click("#runFile");
    await page.waitForFunction(() => /GPU 뇌/.test(document.querySelector("#viewBanner")?.textContent || ""), null, { timeout: 120000 }).catch(() => {});
    await page.waitForTimeout(4000);
    await page.screenshot({ path: "work/web-e2e-gpu.png" });             // mid GPU round: balls, banner
    await idle();
    t = await term();
    const st = await page.evaluate(() => window.webrobotView.state.targets);
    const banner = await page.textContent("#viewBanner");
    log(`10: ${t.match(/GPU: kwvk.*/)?.[0]} · ${t.match(/numpy +\d+개/)?.[0]} · ${t.match(/GPU +\d+개/)?.[0]} · banner "${banner}"`);
    const gpuOk = /GPU_OK/.test(t) && /kwvk \(WebGPU\)/.test(t);
    expect(gpuOk, "lesson 10: the shader runs on the browser's WebGPU and finds the same poses as numpy");
    if (!gpuOk) console.log(t.slice(t.lastIndexOf("python3 lessons/10")).slice(0, 3000));
    const n = (re) => Number(t.match(re)?.[1] ?? -1);
    const npN = n(/numpy +(\d+)개/), gpuN = n(/GPU +(\d+)개/);
    expect(gpuN > npN && npN >= 1, `lesson 10: the GPU brain touches more balls than the numpy brain (${gpuN} vs ${npN})`);
    expect(st.filter((s) => s === "hit").length === gpuN && new RegExp(`${npN}개 +vs +⚡ ${gpuN}개`).test(banner) && !/@@view/.test(t),
      `lesson 10: the 3D view shows the balls (${st.length}) and the score banner`);
  }
  await open(`lessons/${L(6)}`);
  await page.screenshot({ path: "work/web-e2e.png" });
  log("screenshot: work/web-e2e.png");

  // the student edition (kids.html, the same engine): wake the simulator, mission 5 succeeds and earns a star, an
  // error gets Robi's plain-words explanation, the sliders move the arm when no program holds it
  await page.goto(new URL("kids.html?lesson=5", BASE).href);
  await page.waitForSelector(".cm-editor .cm-line");
  await page.click('.choice[data-src="sim"]');
  await page.waitForFunction(() => window.webrobotKids?.rt.vm && document.getElementById("wake").hidden, null, { timeout: 15 * 60_000 });
  const kidsIdle = () => page.waitForFunction(() => !document.getElementById("run").disabled && document.getElementById("stop").disabled, null, { timeout: 15 * 60_000 });
  await page.click("#run"); await page.waitForTimeout(500); await kidsIdle();
  const kids = await page.evaluate(() => ({ robi: document.getElementById("robi").textContent, done: window.webrobotKids.done, trail: window.webrobotView?.state.trail ?? 0,
    out: document.getElementById("out").textContent }));
  expect(/미션 성공|다시 성공/.test(kids.robi) && kids.done.includes("lessons/05_draw_shape.py") && kids.trail > 50 && /완성/.test(kids.out) && !/@@view|^\$ /m.test(kids.out),
    `student edition: mission 5 succeeds (${kids.robi.slice(0, 12)}), has its star, draws the heart (${kids.trail} points), shows only the program's output`);
  await page.evaluate(() => { const v = window.webrobotEditor.view; v.dispatch({ changes: { from: 0, insert: "prnt('hi')\n" } }); });
  await page.click("#run"); await page.waitForTimeout(500); await kidsIdle();
  const kidErr = await page.textContent("#robi");
  expect(/1번째 줄/.test(kidErr) && /prnt/.test(kidErr), `student edition: Robi explains the error (${kidErr.slice(0, 60)}…)`);
  await page.click('.node[data-k="1"]');
  await page.evaluate(() => { const s = document.querySelector("#sliders input"); s.value = 45; s.dispatchEvent(new Event("input")); });
  await page.waitForTimeout(300);
  expect((await page.textContent("#jv0")) === "45°", "student edition: a slider moves the simulated arm");
  await page.screenshot({ path: "work/web-e2e-kids.png" });

  // the physics lab (lab.html): without a Genesis server it loads, shows how to start one, and says so on connect
  const labErrors = [];
  const onLabError = (e) => labErrors.push(e.message);
  page.on("pageerror", onLabError);
  await page.goto(new URL("lab.html?server=ws://127.0.0.1:9", BASE).href);
  await page.waitForSelector(".cm-editor .cm-line");
  await page.click("#go");
  await page.waitForFunction(() => /연결 실패/.test(document.getElementById("state").textContent), null, { timeout: 30000 }).catch(() => {});
  const lab = await page.evaluate(() => ({ state: document.getElementById("state").textContent, howto: document.getElementById("howto").textContent,
    files: document.querySelectorAll("#file option").length, term: document.getElementById("term").textContent }));
  page.off("pageerror", onLabError);
  expect(/연결 실패/.test(lab.state) && /setup\.sh/.test(lab.howto) && lab.files >= 10 && /물리 서버/.test(lab.term) && !labErrors.length,
    `physics lab: loads with ${lab.files} files, explains the server, and reports a missing one (${labErrors.join("; ") || "no page errors"})`);

  // the vocational course: the curriculum and the glossary link each other; a team builds the pick-and-place JOB on
  // the twin, submits it as a link; the station receives it, checks, previews, runs it on the arm in Linux, judges
  const proErrors = [];
  const onProError = (e) => proErrors.push(e.message);
  page.on("pageerror", onProError);
  await page.goto(new URL("pro.html", BASE).href);
  const pro = await page.evaluate(() => ({ units: document.querySelectorAll(".unit").length, words: document.querySelectorAll('.unit .words a[href^="words.html#"]').length }));
  await page.goto(new URL("words.html#movl", BASE).href);
  await page.fill("#q", "사이클");
  const words = await page.evaluate(() => ({ count: document.getElementById("count").textContent, cards: document.querySelectorAll(".term").length }));
  expect(pro.units === 10 && pro.words >= 50 && words.cards >= 3 && /\/ 6\d개/.test(words.count),
    `course: 10 units with ${pro.words} glossary links; the glossary finds ${words.cards} terms for 사이클 (${words.count})`);
  // the student classroom's last mission (the student guide's Stage 6 link) opens; beyond it, the full app
  await page.goto(new URL("kids.html?lesson=10", BASE).href);
  await page.waitForFunction(() => /MISSION 10 \/ 10/.test(document.getElementById("mission")?.textContent ?? ""), null, { timeout: 15000 }).catch(() => {});
  const kids10 = await page.evaluate(() => document.getElementById("mission").textContent);
  await page.goto(new URL("kids.html?lesson=14", BASE).href);
  await page.waitForURL(/app\.html\?lesson=14/, { timeout: 15000 }).catch(() => {});
  expect(/MISSION 10 \/ 10/.test(kids10) && /app\.html\?lesson=14/.test(page.url()), `student classroom: mission 10 opens, lesson 14 goes to the full app (${page.url().split("/").pop()})`);
  // the team workbench: the first visit shows the guide; a wrong program says why it failed; undo takes it back
  await page.goto(new URL("team.html?mission=pick", BASE).href);
  await page.waitForFunction(() => window.webrobotTeam);
  const guided = await page.$eval("#guideDlg", (d) => d.open);
  await page.click("#guideClose");
  await page.click('[data-a="teach"]'); await page.click('[data-add="MOVJ"]'); await page.click('[data-add="CLOSE"]');
  await page.selectOption("#rate", "4"); await page.click("#runBtn");
  await page.waitForFunction(() => !document.getElementById("hint").hidden, null, { timeout: 60000 });
  const hint = await page.textContent("#hint");
  await page.keyboard.press("Control+z"); await page.keyboard.press("Control+z"); await page.keyboard.press("Control+z");
  const undone = await page.evaluate(() => { const p = window.webrobotTeam.editor.get(); return p.points.length + p.steps.length; });
  expect(guided && /큐브 중심에서 [\d.]+ cm/.test(hint) && undone === 0, `team workbench: guide on the first visit, a failed pick says why (${hint.slice(0, 60)}…), three undos empty it`);
  await page.selectOption("#team", "3팀");
  await page.click("#exampleBtn"); await page.selectOption("#rate", "4"); await page.click("#runBtn");
  await page.waitForFunction(() => !document.getElementById("result").hidden, null, { timeout: 60000 });
  const teamRes = await page.textContent("#result");
  await page.click("#submitBtn"); await page.waitForTimeout(300);
  const link = await page.textContent("#subLink");
  expect(/패드 위에/.test(teamRes) && /station\.html#job=WR1\./.test(link), `team workbench: the pick example lands the cube on the twin (${teamRes.trim()}), submit makes a link`);
  await page.goto(link);
  await page.waitForFunction(() => window.webrobotStation?.S.teams.find((t) => t.id === "3팀")?.program);
  await page.click('.tcard[data-id="3팀"]');
  await page.click("#previewBtn");
  await page.waitForFunction(() => document.getElementById("f2").classList.contains("done"), null, { timeout: 60000 });
  const runDisabledBefore = await page.$eval("#realRunBtn", (b) => b.disabled);
  for (const c of await page.$$(".ok3")) await c.check();
  await page.click("#simBtn");
  await page.waitForFunction(() => !document.getElementById("realRunBtn").disabled, null, { timeout: 10 * 60_000 });
  await page.click("#realRunBtn");
  await page.waitForFunction(() => !document.getElementById("passBtn").disabled || /오류|정지/.test(document.getElementById("result").textContent), null, { timeout: 5 * 60_000 });
  const f5 = await page.textContent("#f5msg");
  await page.click("#passBtn");
  const station = await page.evaluate(() => { const t = window.webrobotStation.S.teams.find((x) => x.id === "3팀"); return { results: t.results.map((r) => `${r.mode}:${r.ok}`), rank: document.getElementById("rank").textContent }; });
  page.off("pageerror", onProError);
  expect(runDisabledBefore && /3D 판정 성공/.test(f5) && station.results.join() === "preview:true,simarm:true" && /3팀/.test(station.rank) && !proErrors.length,
    `robot station: received v1, previewed, ran on the arm in Linux (${f5.trim()}), judged, ranked (${station.results.join()}; ${proErrors.join("; ") || "no page errors"})`);
} catch (e) {
  ok = false; log(`error: ${e.message}`);
  await page.screenshot({ path: "work/web-e2e-error.png" }).catch(() => {});
  console.log((await page.textContent("#term").catch(() => "")).slice(-1500));
} finally {
  await browser.close(); server?.kill();
}
log(ok ? "PASS" : "FAIL");
process.exit(ok ? 0 : 1);
