// The browser page (app.html): boot Debian in unkernel, attach the SO-101 (Web Serial, or the simulator) as
// /dev/ttyACM0, and run the student's Python files in the guest. Layout: the 3D arm on the left, a small IDE on the
// right (file explorer, tabs, editor, terminal), a status bar at the bottom. The panels are resizable.
// The engine (boot, bridge, running programs) is runtime.mjs, shared with the student edition (kids.html).
import { createRuntime, applyViewLine, stripAnsi, TRACE, toDeg, BOOT_STEPS } from "./runtime.mjs";
import { LESSONS } from "./lessons.mjs";
import { Workspace, HELPERS } from "./workspace.mjs";

const here = (p) => new URL(p, import.meta.url).href;
const params = new URLSearchParams(location.search);

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

// ---- terminal output ---------------------------------------------------------------------------------------
const term = $("term");
function print(text, color) {
  const atEnd = term.scrollTop + term.clientHeight >= term.scrollHeight - 4;
  const span = document.createElement("span");
  if (color) span.style.color = color;
  text = stripAnsi(text);
  const m = text.match(TRACE);
  if (m && ws.exists(m[1])) {
    // the file and line become a link that opens the file at that line
    const a = document.createElement("a");
    a.className = "err"; a.textContent = m[0]; a.title = "이 줄로 이동";
    a.onclick = () => openFile(m[1], { errorLine: Number(m[2]) });
    span.append(text.slice(0, m.index), a, text.slice(m.index + m[0].length));
  } else span.textContent = text;
  term.append(span);
  if (atEnd) term.scrollTop = term.scrollHeight;
  mcpApp.onPrint?.(text);
}
const mcpApp = {};          // the MCP link's hooks (mcp-link.mjs), filled at the end when the link is on
const say = (m) => print(`\n▶ ${m}\n`, "#58a6ff");
$("clearTerm").onclick = () => { term.textContent = ""; };

// ---- state: top badge and status bar -------------------------------------------------------------------------
function state(text, kind = "") {
  const b = $("state"); b.textContent = text; b.className = `badge ${kind}`;
  $("ledLinux").className = `led ${kind}`;
  $("sbLinux").textContent = rt?.vm ? `Linux: ${text}` : text;
}

// ---- boot progress: which stage, how long each took, and what the installer is doing right now -------------
// The stages are real ones (the page's own steps and the "@@step" marks of the guest setup); nothing is estimated.
// The time of the last complete boot on this browser is remembered, so the page can say what to expect.
const STEPS = BOOT_STEPS;
const progress = {
  t0: 0, at: {}, timer: null, current: null,
  el: (id) => document.querySelector(`#steps li[data-id="${id}"]`),
  bar: (id) => document.querySelector(`#pbar i[data-id="${id}"]`),
  begin() {
    $("steps").innerHTML = STEPS.map(([id, name]) => `<li data-id="${id}"><span class="mark">○</span><span>${name}</span><span class="t"></span></li>`).join("");
    $("pbar").innerHTML = STEPS.map(([id]) => `<i data-id="${id}"></i>`).join("");
    $("progress").hidden = false; $("progress").classList.remove("compact");
    this.t0 = performance.now(); this.at = {}; this.current = null;
    const last = store.get("webrobot.lastBoot", null);
    $("phint").textContent = last
      ? `지난번에는 ${last.seconds}초 걸렸습니다${last.installed ? " (패키지를 새로 설치함)" : ""}.`
      : "처음 방문이면 Linux 이미지(약 57MB)를 받느라 30초쯤 걸릴 수 있습니다. 다음부터는 몇 초입니다.";
    this.timer = setInterval(() => this.tick(), 200);
    this.tick();
  },
  tick() {
    const now = performance.now();
    $("ptotal").textContent = `${((now - this.t0) / 1000).toFixed(0)}초`;
    if (this.current) this.el(this.current).querySelector(".t").textContent = `${((now - this.at[this.current]) / 1000).toFixed(0)}초`;
  },
  mark(id, cls, mark, note) {
    const li = this.el(id); li.className = cls; li.querySelector(".mark").textContent = mark;
    if (note !== undefined) li.querySelector(".t").textContent = note;
    this.bar(id).className = cls;
  },
  start(id) {
    if (this.current === id) return;
    this.finish();
    this.current = id; this.at[id] = performance.now();
    this.mark(id, "active", "●");
    $("ptitle").textContent = `${STEPS.findIndex(([s]) => s === id) + 1}/${STEPS.length} · ${STEPS.find(([s]) => s === id)[1]}`;
    $("pact").textContent = "";
  },
  finish(note) {
    if (!this.current) return;
    this.mark(this.current, "done", "✓", note ?? `${((performance.now() - this.at[this.current]) / 1000).toFixed(1)}초`);
    this.current = null;
  },
  skip(id, note) { this.mark(id, "done", "✓", note); },
  prebuilt(yes) { if (yes && !store.get("webrobot.lastBoot", null)) $("phint").textContent = "Python과 LeRobot이 들어 있는 이미지를 씁니다. 설치 단계는 건너뜁니다."; },
  activity(line) { const s = line.trim(); if (s) $("pact").textContent = s; },
  end(ok, installed) {
    clearInterval(this.timer);
    const seconds = Math.round((performance.now() - this.t0) / 1000);
    if (ok) {
      this.finish();
      $("ptitle").textContent = "준비 완료";
      $("ptotal").textContent = `모두 ${seconds}초`;
      $("pact").textContent = "";
      store.set("webrobot.lastBoot", { seconds, installed });
      // after a few seconds the box shrinks to its title line, to leave the room to the output
      setTimeout(() => $("progress").classList.add("compact"), 4000);
    } else {
      if (this.current) this.mark(this.current, "fail", "✕");
      $("ptitle").textContent = "멈췄습니다";
      $("phint").textContent = "아래 터미널의 마지막 줄을 확인하세요. ▶ 시작하기를 다시 누르면 처음부터 시도합니다.";
    }
  },
};

// ---- the engine ------------------------------------------------------------------------------------------------
const rt = createRuntime({
  print, say, state, progress,
  busy(on) {
    // while a program runs, ▶ and the command line are off and ■ is on; they come back when it ends
    $("runFile").disabled = on; $("line").disabled = on || !rt.source; $("cmd").querySelector("button").disabled = on || !rt.source;
    $("stopFile").disabled = !on;
    $("leaderBtn").disabled = on;                 // the arms cannot change places under a running program
  },
  connected() { $("welcome").hidden = true; },
  stats(text) { $("stats").textContent = text; },
});
const joints = rt.joints;

// ---- the 3D view and the joint table -------------------------------------------------------------------------
// With the simulator the pose comes straight from its servos; with a real arm from what the guest's program read.
// The view is loaded on its own, so a browser without WebGL still works.
let view = null;
import("./arm3d.mjs").then(({ createArm3D }) => { view = createArm3D($("view")); window.webrobotView = view; })
  .catch((e) => { $("viewFail").style.display = "flex"; console.error("3D view:", e); });
$("clearTrail").onclick = () => { view?.clearTrail(); view?.clearCloud(); view?.setTargets([]); showBanner(""); };
/** The big caption over the 3D view: "TITLE|BIG|SMALL" (any part may be empty); "" hides it. */
function showBanner(text) {
  const el = $("viewBanner"), [title = "", big = "", small = ""] = text.split("|");
  el.hidden = !text;
  el.innerHTML = `<div class="t">${esc(title)}</div><div class="b">${esc(big)}</div><div class="s">${esc(small)}</div>`;
}
$("resetScene").onclick = () => view?.resetScene();
$("resetCam").onclick = () => view?.resetCamera();

$("joints").innerHTML = [...joints].map(([id, j]) =>
  `<tr><td>${id}</td><td>${j.name}</td><td class="s"><input type="range" min="0" max="4095" value="2048" data-id="${id}" aria-label="${j.name}" disabled></td>` +
  `<td class="v" data-steps="${id}">2048</td><td class="v" data-deg="${id}">0.0°</td></tr>`).join("");
const sliders = [...document.querySelectorAll("#joints input")];
// Hand-guiding the simulator: with torque off a slider moves the joint, as a hand moves a real arm's.
for (const s of sliders) s.oninput = () => rt.moveByHand(Number(s.dataset.id), Number(s.value));
function updateJoints() {
  const deg = [], all = rt.jointSteps();
  for (const [id] of joints) {
    const sv = rt.simServo(id);
    const steps = all[id - 1];
    deg.push(toDeg(steps));
    const s = sliders[id - 1];
    if (sv) {
      const locked = !rt.handFree(id);
      if (s.disabled !== locked) { s.disabled = locked; s.title = locked ? "토크가 켜져 있어 프로그램이 이 관절을 잡고 있습니다" : "드래그해서 관절을 움직이세요"; }
      if (document.activeElement !== s || locked) s.value = steps;
    }
    document.querySelector(`[data-steps="${id}"]`).textContent = steps;
    document.querySelector(`[data-deg="${id}"]`).textContent = `${toDeg(steps).toFixed(1)}°`;
  }
  if (view) {
    view.setJoints(deg);
    const { tip, cube } = view.state;
    $("tipInfo").textContent = `끝점 x ${tip.x.toFixed(1)}  y ${tip.y.toFixed(1)}  z ${tip.z.toFixed(1)} cm` +
      (cube.held ? "  · 상자 잡음" : cube.onTarget ? "  · ✓ 목표 도착" : "");
  }
}
setInterval(updateJoints, 33);

// ---- resizable panels: the 3D panel's width and the terminal's height, remembered ---------------------------
function splitter(gutter, { axis, cssVar, def, min, max, measure }) {
  const root = document.documentElement;
  const set = (pct) => { pct = Math.max(min, Math.min(max, pct)); root.style.setProperty(cssVar, `${pct}%`); store.set(`webrobot.${cssVar}`, pct); };
  const saved = store.get(`webrobot.${cssVar}`, null);
  if (saved != null) root.style.setProperty(cssVar, `${saved}%`);
  gutter.addEventListener("pointerdown", (e) => {
    e.preventDefault(); gutter.setPointerCapture(e.pointerId);
    gutter.classList.add("drag"); document.body.classList.add("dragging");
    const move = (ev) => set(measure(ev));
    const up = () => { gutter.classList.remove("drag"); document.body.classList.remove("dragging"); gutter.removeEventListener("pointermove", move); gutter.removeEventListener("pointerup", up); };
    gutter.addEventListener("pointermove", move); gutter.addEventListener("pointerup", up);
  });
  gutter.addEventListener("dblclick", () => set(def));
  gutter.addEventListener("keydown", (e) => {        // keyboard: arrows move it 2%
    const cur = parseFloat(getComputedStyle(root).getPropertyValue(cssVar)) || def;
    const d = { x: { ArrowLeft: -2, ArrowRight: 2 }, y: { ArrowUp: 2, ArrowDown: -2 } }[axis][e.key];
    if (d) { e.preventDefault(); set(cur + d); }
  });
}
splitter($("gutterY"), { axis: "y", cssVar: "--term", def: 34, min: 12, max: 75,
  measure: (e) => { const r = $("work").getBoundingClientRect(); return ((r.bottom - e.clientY) / r.height) * 100; } });

// ---- what is shown: the run column always; the program list, the code, the command line and the 3D size on demand ----
// (code is mostly written with an AI helper now: the editor is closed until asked for, or until an error points into it)
const ui = { explorer: true, code: false, cmd: false, view: "small", ...store.get("webrobot.ui", {}) };
const narrow = () => matchMedia("(max-width: 1000px)").matches;
function applyUi() {
  $("layout").classList.toggle("noExplorer", !ui.explorer);
  $("layout").classList.toggle("noView", ui.view === "off");
  $("layout").classList.toggle("bigView", ui.view === "big");
  if (!ui.code) ui.full = false;                                     // the full screen is the code's: closing the code ends it
  $("layout").classList.toggle("codeFull", !!ui.full);
  $("codeFull").setAttribute("aria-pressed", !!ui.full);
  $("codeFull").innerHTML = ui.full ? '⤡<span class="lbl"> 작게 보기</span>' : '⤢<span class="lbl"> 전체 보기</span>';
  $("work").classList.toggle("code", ui.code);
  $("work").classList.toggle("cmd", ui.cmd);
  $("codeToggle").setAttribute("aria-pressed", ui.code); $("cmdToggle").setAttribute("aria-pressed", ui.cmd);
  $("viewBig").setAttribute("aria-pressed", ui.view === "big"); $("viewBig").title = ui.view === "big" ? "3D 화면 작게" : "3D 화면 크게";
  $("viewShow").hidden = ui.view !== "off";
  store.set("webrobot.ui", ui);
  requestAnimationFrame(() => editor?.view?.requestMeasure());     // the editor measures itself again once shown
}
function setUi(change) { Object.assign(ui, change); applyUi(); }
$("toggleExplorer").onclick = () => {
  if (narrow()) $("layout").classList.toggle("showExplorer");       // small screens: the list opens over the page
  else setUi({ explorer: !ui.explorer });
};
$("codeToggle").onclick = () => setUi({ code: !ui.code });
$("codeFull").onclick = () => setUi({ code: true, full: !ui.full });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !e.defaultPrevented && ui.full && !document.querySelector("dialog[open]")) setUi({ full: false }); });
$("cmdToggle").onclick = () => { setUi({ cmd: !ui.cmd }); if (ui.cmd) $("line").focus(); };
$("viewBig").onclick = () => setUi({ view: ui.view === "big" ? "small" : "big" });
$("viewHide").onclick = () => setUi({ view: "off" });
$("viewShow").onclick = () => setUi({ view: "small" });
document.addEventListener("click", (e) => { if (!e.target.closest("#more")) $("more").open = false; });   // the ⋯ menu closes on a click outside
for (const el of $("more").querySelectorAll(".menu a, .menu button")) el.addEventListener("click", () => { $("more").open = false; });
applyUi();

// ---- workspace, explorer, tabs, editor ------------------------------------------------------------------------
const ws = new Workspace(here("../guest/"));
const lessonOf = (p) => LESSONS.find((l) => `lessons/${l.file}` === p);
const done = new Set(store.get("webrobot.done", []));      // lessons that ran to the end at least once
let editor = null;

function renderExplorer() {
  const item = (p) => {
    const l = lessonOf(p), k = l ? LESSONS.indexOf(l) + 1 : 0, name = p.split("/")[1];
    const dirty = ws.edited(p) ? '<i class="dot" title="수정함"></i>' : "";
    const acts = p.startsWith("my/")
      ? `<span class="acts"><button data-act="rename" title="이름 바꾸기">✎</button><button data-act="download" title="내려받기">⬇</button><button data-act="delete" title="삭제">🗑</button></span>` : "";
    const helper = p.startsWith("lessons/") && HELPERS[name];
    const label = l ? `${esc(l.title)}<small>${esc(name)}</small>` : helper ? `${helper}<small>${esc(name)}</small>` : esc(name);
    return `<div class="file${p === ws.active ? " active" : ""}${done.has(p) ? " done" : ""}" role="treeitem" tabindex="0" data-path="${esc(p)}">` +
      `<span class="n">${k || (p.startsWith("my/") ? "📄" : "⚙")}</span><span class="t">${label}</span>${dirty}${acts}</div>`;
  };
  $("files").innerHTML = `<div class="group">📘 레슨 (${done.size}/${LESSONS.length} 완료)</div>` +
    ws.lessons().filter((p) => !HELPERS[p.split("/")[1]]).map(item).join("") +
    Object.keys(HELPERS).map((f) => item(`lessons/${f}`)).join("") +
    `<div class="group">📁 내 파일</div>` + (ws.myFiles().map(item).join("") || `<div class="file" style="color:var(--dim);cursor:default">＋ 새 파일로 시작하세요</div>`);
  for (const el of $("files").querySelectorAll(".file[data-path]")) {
    el.onclick = (e) => {
      const act = e.target.closest("button")?.dataset.act, p = el.dataset.path;
      if (act === "rename") return renameFile(p);
      if (act === "download") return downloadFile(p);
      if (act === "delete") return deleteFile(p);
      openFile(p);
    };
    el.onkeydown = (e) => { if (e.key === "Enter") openFile(el.dataset.path); if (e.key === "Delete" && el.dataset.path.startsWith("my/")) deleteFile(el.dataset.path); };
  }
}
function renderTabs() {
  $("tabs").innerHTML = ws.openTabs.map((p) => {
    const l = lessonOf(p), name = p.split("/")[1];
    return `<div class="tab${p === ws.active ? " active" : ""}" role="tab" data-path="${esc(p)}" title="${esc(p)}">` +
      `${l ? `<span style="color:var(--acc)">${LESSONS.indexOf(l) + 1}</span>` : ""}${esc(name)}${ws.edited(p) ? '<i class="dot"></i>' : ""}` +
      `<button class="x" title="닫기">×</button></div>`;
  }).join("");
  for (const el of $("tabs").querySelectorAll(".tab")) {
    el.onclick = (e) => { if (e.target.closest(".x")) closeTab(el.dataset.path); else openFile(el.dataset.path); };
    el.onauxclick = (e) => { if (e.button === 1) closeTab(el.dataset.path); };
  }
  $("tabs").querySelector(".tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}
function renderLessonCard() {
  const p = ws.active, l = lessonOf(p), card = $("lessonCard");
  $("resetFile").hidden = !ws.isLesson(p ?? "");
  $("resetFile").disabled = !ws.edited(p ?? "");
  $("lessonToggle").hidden = !l;
  if (!l) {
    // not a lesson: what the file is, and the two ways to change it (the editor, or an AI helper)
    const name = (p ?? "").split("/")[1] ?? "", helper = ws.isLesson(p ?? "") && HELPERS[name];
    card.hidden = !p;
    card.innerHTML = `<h3>${helper ? `${esc(helper)} <span class="lv">${esc(name)}</span>` : `📄 ${esc(name)} <span class="lv">내 파일</span>`}</h3>` +
      `<p>${helper ? "레슨들이 함께 쓰는 도우미 코드예요. 실행하는 파일이 아니라 다른 파일이 불러 써요." : `${ws.read(p ?? "")?.split("\n").length ?? 0}줄 · ▶ 실행으로 바로 돌려 보세요.`}</p>` +
      `<p class="try">✏️ 고치기: 〈/〉 코드로 직접 고치거나, AI 도우미(Claude Code 등)에게 맡기세요 (? 도움말의 'AI로 코딩하기').</p>`;
    return;
  }
  card.hidden = !store.get("webrobot.showCard", true);
  const k = LESSONS.indexOf(l), level = k < 3 ? "기초" : k < 6 ? "응용" : "심화";
  const unavailable = l.needs === "lerobot" && rt.vm && !rt.hasLeRobot;
  card.innerHTML = `<h3>${k + 1}. ${esc(l.title)} <span class="lv">${level}</span>${done.has(p) ? '<span class="lv" style="color:var(--ok);border-color:var(--ok)">완료 ✓</span>' : ""}</h3>` +
    `<p>${esc(l.goal)}</p>` +
    `<div class="tags">${l.tags.map((t) => `<span>${esc(t)}</span>`).join("")}${l.moves ? '<span class="moves">팔이 움직임</span>' : "<span>읽기만 함</span>"}</div>` +
    `<p class="try">💡 도전: ${esc(l.try)}</p>` +
    (unavailable ? `<p style="color:var(--bad)">이 레슨은 WebRobot 이미지(LeRobot 포함)에서만 실행됩니다.</p>` : "") +
    `<div class="nav">${k > 0 ? `<button data-go="${k - 1}">← ${k}. ${esc(LESSONS[k - 1].short)}</button>` : ""}` +
    `${k < LESSONS.length - 1 ? `<button data-go="${k + 1}">${k + 2}. ${esc(LESSONS[k + 1].short)} →</button>` : ""}</div>`;
  for (const b of card.querySelectorAll("[data-go]")) b.onclick = () => openFile(`lessons/${LESSONS[Number(b.dataset.go)].file}`);
}
$("lessonToggle").onclick = () => { store.set("webrobot.showCard", $("lessonCard").hidden); renderLessonCard(); };

function openFile(p, { errorLine, reload } = {}) {
  if (!ws.exists(p)) return;
  if (!ws.openTabs.includes(p)) ws.openTabs.push(p);
  ws.active = p; ws.save();
  editor?.open(p, ws.read(p));
  if (reload) editor?.reset(p, ws.read(p));      // the text changed outside the editor (the MCP link wrote it)
  renderTabs(); renderExplorer(); renderLessonCard(); updateSaved();
  $("curFile").textContent = p;                 // the card below says what it is; here: which file runs
  $("layout").classList.remove("showExplorer");
  if (errorLine) { setUi({ code: true }); requestAnimationFrame(() => editor?.gotoError(errorLine)); }
}
function closeTab(p) {
  const i = ws.openTabs.indexOf(p);
  ws.openTabs.splice(i, 1);
  if (ws.active === p) ws.active = ws.openTabs[Math.min(i, ws.openTabs.length - 1)] ?? null;
  ws.save();
  if (ws.active) openFile(ws.active);
  else { editor?.open("(none)", "# 왼쪽 탐색기에서 파일을 여세요.\n"); renderTabs(); renderExplorer(); renderLessonCard(); }
}
function updateSaved() {
  const p = ws.active;
  $("sbSaved").textContent = !p ? "" : ws.isLesson(p) ? (ws.edited(p) ? "● 수정함 (브라우저에 저장됨)" : "원본") : "브라우저에 저장됨";
}

// dialogs: a name for a new or renamed file
function askName(title, initial) {
  return new Promise((resolve) => {
    const d = $("nameDialog"), input = $("nameInput");
    $("nameTitle").textContent = title; input.value = initial; $("nameErr").textContent = "";
    const check = () => {
      let n = input.value.trim();
      if (n && !n.includes(".")) n += ".py";
      const err = n === initial ? null : ws.checkName(n);
      $("nameErr").textContent = err ?? ""; $("nameOk").disabled = !!err || !n;
      return err ? null : n;
    };
    input.oninput = check;
    d.onclose = () => resolve(d.returnValue === "ok" ? check() : null);
    d.showModal(); input.focus(); input.select(); check();
  });
}
async function newFile() {
  let k = 1; while (ws.exists(`my/program${k}.py`)) k++;
  const name = await askName("새 파일 (내 파일)", `program${k}.py`);
  if (!name) return;
  openFile(ws.create(name, `# ${name}\nfrom so101 import Arm\n\n`));
  editor?.focus();
}
async function renameFile(p) {
  const name = await askName("이름 바꾸기", p.split("/")[1]);
  if (!name || name === p.split("/")[1]) return;
  const to = ws.rename(p, name);
  editor?.rename(p, to);
  openFile(ws.active ?? to);
}
function deleteFile(p) {
  if (!confirm(`'${p.split("/")[1]}' 파일을 지울까요? 되돌릴 수 없습니다.\n(필요하면 먼저 ⬇ 내려받기로 PC에 저장하세요)`)) return;
  ws.remove(p); editor?.forget(p);
  if (ws.active) openFile(ws.active); else closeTab(p);
  renderExplorer();
}
function downloadFile(p) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ws.read(p)], { type: "text/x-python" }));
  a.download = p.split("/")[1]; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$("newFile").onclick = newFile;
$("uploadFile").onclick = () => $("uploadInput").click();
$("uploadInput").onchange = async (e) => {
  let last = null;
  for (const f of e.target.files) {
    if (f.size > 512 * 1024) { alert(`${f.name}: 512KB보다 큰 파일은 올릴 수 없습니다`); continue; }
    let name = f.name.replace(/[^A-Za-z0-9_.\-]/g, "_");
    while (ws.exists(`my/${name}`)) name = name.replace(/(\.\w+)?$/, "_1$1");
    last = ws.create(name, await f.text());
  }
  e.target.value = "";
  if (last) openFile(last);
};
$("downloadFile").onclick = () => ws.active && downloadFile(ws.active);
$("resetFile").onclick = () => {
  const p = ws.active;
  if (!p || !ws.edited(p) || !confirm("고친 내용을 버리고 원래 코드로 되돌릴까요?")) return;
  ws.reset(p); editor?.reset(p, ws.read(p));
  renderTabs(); renderExplorer(); renderLessonCard(); updateSaved();
};
$("helpBtn").onclick = () => $("helpDialog").showModal();

// ---- running programs in the guest, streamed into the terminal ----------------------------------------------
const stop = () => rt.stop();
$("stopFile").onclick = stop;

// path: a file to open and run (the MCP link); approved: the person already allowed it (the link asked)
async function runFile(path, { approved = false } = {}) {
  if (rt.busy) return null;
  if (path) openFile(path);
  const p = ws.active;
  const refuse = (m) => { say(m); throw new Error(m); };
  if (!p) return say("실행할 파일을 탐색기에서 여세요.");
  if (!(await boot())) return null;
  if (rt.source === "device") return refuse("기타 장치 모드에서는 레슨 대신 터미널에서 직접 실행하세요. 예: cd ~/ws/my && python3 파일.py");
  const l = lessonOf(p), real = rt.source === "serial" || rt.source === "serial2";
  if (l?.needs === "lerobot" && !rt.hasLeRobot) return refuse("이 레슨은 WebRobot 이미지(LeRobot 포함)에서만 실행됩니다.");
  if (real && !approved && (l ? l.moves : true) && !confirm(`실제 로봇팔이 움직일 수 있습니다 (${p.split("/")[1]}). ` +
    (rt.cal ? "각 관절은 보정한 범위 안에서만" : "각 관절은 시작 자세에서 최대 ±25°까지만") +
    " 움직이고, 끝나면 처음 자세로 돌아가 힘을 풉니다.\n\n팔 주변을 비웠나요?")) return null;
  editor?.clearError();
  view?.clearTrail(); view?.clearCloud(); view?.setTargets([]); showBanner("");
  view?.setTrailMode("fade");                                              // each run draws its own path
  // so101.view() lines steer the 3D view and are not shown in the terminal
  const { ok, code, stopped, errAt } = await rt.runFile(ws, p, {
    real, label: `python3 ${p}${ws.edited(p) ? "   (수정한 코드)" : ""}`,
    onView: (line) => applyViewLine(line, view, showBanner),
  });
  const lastRunSeconds = rt.lastRunSeconds;
  $("sbRun").innerHTML = `${ok ? "✓" : stopped ? "■" : "✕"} ${esc(p.split("/")[1])} · ${stopped ? "정지함" : ok ? "성공" : `오류 (종료 코드 ${code ?? "?"})`} · ${lastRunSeconds.toFixed(1)}초`;
  $("sbRun").style.color = ok ? "var(--ok)" : stopped ? "var(--dim)" : "var(--bad)";
  if (ok && l) { done.add(p); store.set("webrobot.done", [...done]); renderExplorer(); renderLessonCard(); }
  if (!ok && !stopped) {
    if (errAt) {
      print(`\n↑ 오류 위치: ${errAt.path} ${errAt.line}번째 줄 (빨간 링크를 누르면 이동)\n`, "#ff7b72");
      if (errAt.path === ws.active) { setUi({ code: true }); requestAnimationFrame(() => editor?.gotoError(errAt.line)); }   // the error opens the code at its line
    }
  }
  return { ok, code, stopped, errAt };
}
$("runFile").onclick = () => runFile().catch(() => {});

// the command line: history with ↑/↓, run in the guest from ~/ws
const history = store.get("webrobot.history", []);
let hpos = history.length;
$("line").onkeydown = (e) => {
  if (e.key === "ArrowUp" && hpos > 0) { e.preventDefault(); $("line").value = history[--hpos]; }
  if (e.key === "ArrowDown") { e.preventDefault(); hpos = Math.min(history.length, hpos + 1); $("line").value = history[hpos] ?? ""; }
};
$("cmd").onsubmit = async (e) => {
  e.preventDefault();
  const c = $("line").value.trim();
  if (!c) return;
  $("line").value = "";
  if (history.at(-1) !== c) { history.push(c); store.set("webrobot.history", history.slice(-100)); }
  hpos = history.length;
  await rt.runExclusive(`${ws.syncScript()} && cd ~/ws && ${c}`, { label: c });
  ws.markSynced();
  $("line").focus();
};

// global shortcuts (the editor has its own for when it has the focus)
document.addEventListener("keydown", (e) => {
  if (e.defaultPrevented) return;              // the editor handled it
  if (e.key === "F5" && !e.shiftKey) { e.preventDefault(); runFile().catch(() => {}); }
  else if (e.key === "F5" && e.shiftKey) { e.preventDefault(); stop(); }
});

// ---- boot: connect the robot, start Linux, bridge /dev/ttyACM0 -------------------------------------------------
$("source").onchange = () => {
  $("baud").hidden = $("source").value !== "device";
  $("welcomeStart").textContent = { sim: "▶ 시뮬레이터로 시작하기", serial: "▶ 실제 SO-101 연결하고 시작하기",
    serial2: "▶ 팔로워 팔부터 연결하고 시작하기", device: "▶ USB 장치 연결하고 시작하기" }[$("source").value];
  $("sbDevice").textContent = `장치: ${$("source").selectedOptions[0].textContent.split(" (")[0]}`;
};
$("source").onchange();

// Connect the device and boot Linux (runtime.mjs); the page's part is the buttons and what they say.
// source: given by the MCP link (no click): a real arm then opens a port this site was allowed before
async function boot(source) {
  if (rt.booting) return rt.booting;          // first: rt.vm is set halfway through a boot
  if (rt.vm) return true;
  if (source) { $("source").value = source; $("source").onchange(); }
  $("boot").disabled = true; $("source").disabled = true; $("welcomeStart").disabled = true;
  $("runFile").disabled = true; $("runFile").textContent = "⏳ 준비 중";      // ▶ waits for the boot it started
  const src = $("source").value;
  if (src === "serial2") say("두 팔 모드: 이 사이트에 허용된(Paired) 두 포트를 함께 열고, 모터 전압으로 리더·팔로워를 구분합니다. 처음 쓰는 PC에서는 포트 선택 창이 뜨니 팔 하나씩 고르세요.");
  const ok = await rt.boot(src, { baud: $("baud").value, granted: !!source });
  if (ok) {
    $("boot").textContent = "✓ 연결됨";
    $("line").disabled = false; $("cmd").querySelector("button").disabled = false;
    $("source3d").textContent = { sim: "시뮬레이터", serial: "실제 SO-101", serial2: "실제 SO-101 (팔로워)", device: "기타 장치" }[src];
    $("leaderBtn").hidden = src !== "serial2";
    renderLessonCard();
    if (src === "serial2") leaderButton();
    if (src === "serial2" && !rt.leader) say("팔로워 팔 연결 완료. 이제 위쪽 '🦾 리더 팔 연결'을 눌러 두 번째 포트(리더 팔)를 고르세요.");
    else if (src === "serial2") say("두 팔 준비 완료. '11 로봇 진단'으로 확인한 뒤 '12 리더 팔로 조종하기'를 실행해 보세요.");
    else if (src === "device") say("기타 장치: /dev/ttyACM0 를 Python(pyserial)이나 리눅스 명령으로 쓰세요. 예: python3 -c \"import serial; s=serial.Serial('/dev/ttyACM0'); print(s.readline())\"");
    else say("준비 완료. 왼쪽 탐색기에서 레슨을 고르고 ▶ 실행(F5)을 누르세요. 코드를 고쳐서 다시 실행해도 됩니다.");
  } else {
    $("boot").disabled = false; $("source").disabled = false; $("welcomeStart").disabled = false;
  }
  $("runFile").disabled = false; $("runFile").textContent = "▶ 실행";
  return ok;
}
$("boot").onclick = () => boot(null);
// ---- 🧠 GPU 학습: demonstrations (lesson 14) -> the classroom GPU server (arena server, "learn") -> ~/ws/models ----
const LEARN_KEY = "webrobot.learn.server";
$("learnServer").value = new URLSearchParams(location.search).get("learn") || localStorage.getItem(LEARN_KEY) || localStorage.getItem("webrobot.arena.server") || "";
async function learnTasks() {
  const sel = $("learnTask");
  if (!rt.vm) { sel.replaceChildren(new Option("먼저 ▶ 시작하기 (리눅스를 켜야 시범을 읽을 수 있어요)", "")); return; }
  const tasks = await rt.listTasks();
  sel.replaceChildren(...(tasks.length ? tasks.map((t) => new Option(`${t.task} (시범 ${t.episodes}개)`, t.task)) : [new Option("녹화한 시범이 없어요: 레슨 14를 먼저 실행하세요", "")]));
}
function learnChart(points) {
  const cv = $("learnChart"), g = cv.getContext("2d"), w = cv.width, h = cv.height;
  g.clearRect(0, 0, w, h);
  g.fillStyle = "#8b949e"; g.font = "11px system-ui";
  if (!points.length) { g.fillText("학습 오차 (°²): 학습을 시작하면 그려져요", 10, h / 2); return; }
  const lg = (v) => Math.log10(Math.max(v, 1e-3)), ys = points.map((p) => lg(p[1]));
  const y0 = Math.min(...ys), y1 = Math.max(...ys) + 1e-6, x1 = points.at(-1)[0] || 1;
  g.strokeStyle = "#a371f7"; g.lineWidth = 2; g.beginPath();
  points.forEach(([x, v], i) => { const X = 36 + (x / x1) * (w - 46), Y = 10 + (1 - (lg(v) - y0) / (y1 - y0)) * (h - 30); i ? g.lineTo(X, Y) : g.moveTo(X, Y); });
  g.stroke();
  g.fillText(`${points[0][1].toFixed(1)}°²`, 2, 16); g.fillText(`${points.at(-1)[1].toFixed(2)}°²`, 2, h - 18);
  g.fillText(`학습 ${points.at(-1)[0]}회`, w - 80, h - 4);
}
window.webrobotApp = { rt };                     // for the console and automated tests
$("learnBtn").onclick = async () => { learnChart([]); $("learnDialog").showModal(); await learnTasks(); };
$("learnRefresh").onclick = learnTasks;
$("learnGo").onclick = async () => {
  const url = $("learnServer").value.trim(), task = $("learnTask").value, status = (t) => { $("learnStatus").textContent = t; };
  if (!url) return status("GPU 서버 주소를 넣어 주세요 (선생님께 받은 wss://… 주소).");
  if (!task) return status("과제를 골라 주세요. 없으면 레슨 14로 시범을 먼저 녹화하세요.");
  localStorage.setItem(LEARN_KEY, url);
  $("learnGo").disabled = true;
  try {
    status("시범을 읽는 중…");
    const episodes = await rt.readDemos(task);
    status(`시범 ${episodes.length}개를 GPU 서버로 보내는 중…`);
    const points = [], t0 = performance.now();
    const model = await new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.onopen = () => ws.send(JSON.stringify({ type: "learn", name: task, episodes, epochs: Number($("learnEpochs").value) }));
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.type === "learn_queued") status(m.position ? `대기 중: 앞에 ${m.position}개 조가 학습하고 있어요…` : "학습을 시작합니다…");
        else if (m.type === "learn_progress") { points.push([m.epoch, m.loss]); learnChart(points); status(`${m.device === "cuda" ? "GPU" : m.device}에서 학습 중: ${m.epoch}/${m.epochs}회, 오차 ${m.loss.toFixed(2)}°²`); }
        else if (m.type === "learn_done") { ws.close(); resolve(m.model); }
        else if (m.type === "learn_error") { ws.close(); reject(new Error(m.error)); }
      };
      ws.onerror = () => reject(new Error(`${url} 에 연결하지 못했어요. 주소와 서버를 확인하세요.`));
    });
    status("학습 끝! 모델을 리눅스로 옮기는 중…");
    await rt.writeGuestFile(`~/ws/models/${task}.json`, JSON.stringify(model));
    status(`✓ 끝 (${((performance.now() - t0) / 1000).toFixed(0)}초, ${model.device === "cuda" ? "GPU" : model.device}에서 ${model.seconds}초 학습, 시범 ${model.episodes}개). ` +
      `레슨 15를 열고 TASK를 "${task}"로 해서 실행하세요. WHICH = "untrained"로 학습 전과 비교할 수 있어요.`);
    say(`🧠 '${task}' 정책을 받았습니다: ~/ws/models/${task}.json. 레슨 15로 실행하세요.`);
  } catch (e) {
    status(`학습하지 못했어요: ${e.message}`);
  } finally {
    $("learnGo").disabled = false;
  }
};

// one button: connect the leader while it is missing; then swap the two arms' roles if they came the wrong way
function leaderButton() {
  const both = !!rt.leader;
  $("leaderBtn").textContent = both ? "⇄ 리더·팔로워 바꾸기" : "🦾 리더 팔 연결";
  $("leaderBtn").title = both ? "진단에서 두 팔이 반대로 잡혔으면 눌러 바꿉니다 (/dev/ttyACM0 = 팔로워, /dev/ttyACM1 = 리더)"
    : "두 번째 팔(사람이 손으로 움직이는 리더 팔)을 /dev/ttyACM1 로 연결";
  if (both) $("source3d").textContent = "실제 SO-101 (리더 + 팔로워)";
}
$("leaderBtn").onclick = async () => {
  try {
    if (rt.leader) {
      if (rt.busy) return say("실행 중인 프로그램을 먼저 멈추세요 (■ 정지).");
      await rt.swapArms();
    } else {
      await rt.connectLeader();
      say("리더 팔 연결 완료 (/dev/ttyACM1). '11 로봇 진단'으로 두 팔을 확인한 뒤 '12 리더 팔로 조종하기'를 실행해 보세요.");
    }
    leaderButton();
  } catch (e) {
    if (!/No port selected/.test(String(e))) say(`리더 팔: ${e.message}`);
  }
};
$("welcomeStart").onclick = () => boot(null);

// ---- start: load the workspace and the editor ------------------------------------------------------------------
state("대기");
await ws.load();
if (!ws.openTabs.length) { ws.openTabs = [`lessons/${LESSONS[0].file}`]; ws.active = ws.openTabs[0]; }
renderExplorer();
try {
  const { createEditor } = await import("./editor.mjs");
  editor = createEditor($("editor"), {
    onChange: (p, text) => {
      if (!ws.exists(p)) return;
      const wasEdited = ws.edited(p);
      ws.write(p, text);
      if (wasEdited !== ws.edited(p)) { renderTabs(); renderExplorer(); renderLessonCard(); }
      updateSaved();
    },
    onRun: () => runFile().catch(() => {}), onStop: stop,
    onCursor: (line, col) => { $("sbCursor").textContent = `줄 ${line}, 칸 ${col}`; },
  });
  window.webrobotEditor = editor;
} catch (e) {
  print(`편집기를 불러오지 못했습니다: ${e}\n`, "#f85149");
}
// ?lesson=N (from the student guide, learn.html): open lesson N
const asked = LESSONS[Number(params.get("lesson")) - 1];
openFile(asked ? `lessons/${asked.file}` : ws.active ?? ws.openTabs[0]);

// #mcp=PORT:TOKEN: an MCP client (Claude Code with tools/webrobot-mcp.mjs) may drive this page
if (/mcp=/.test(location.hash) || sessionStorage.getItem("webrobot.mcp")) {
  const { startMcpLink } = await import("./mcp-link.mjs");
  Object.assign(mcpApp, { rt, ws, term, getView: () => view, showBanner, openFile, runFile, boot: (src) => boot(src) });
  window.webrobotMcp = startMcpLink(mcpApp);
}
