// The browser page: boot Debian in unkernel, attach the SO-101 (Web Serial, or the simulator) as /dev/ttyACM0,
// and run the student's Python files in the guest. Layout: the 3D arm on the left, a small IDE on the right
// (file explorer, tabs, editor, terminal), a status bar at the bottom. The panels are resizable.
import { createKernel, wispBackend, DEFAULT_WISP_SERVERS } from "../unkernel/web.mjs";
import { SimSerialPort, SO101_JOINTS } from "../src/so101-sim.mjs";
import { startSerialBridge, GUEST_SETUP } from "../src/bridge.mjs";
import { FrameParser, INST, STS } from "../src/feetech.mjs";
import { LESSONS } from "./lessons.mjs";
import { Workspace, LESSON_FILES, HELPERS } from "./workspace.mjs";

// Paths relative to this module, so the page works from any directory (a dev server, GitHub Pages, a USB stick).
const here = (p) => new URL(p, import.meta.url).href;
const GUEST_FILES = ["so101_check.py", "wave.py", "lerobot_bus.py"];
// The prebuilt image has Python, pyserial, socat, the Feetech SDK and LeRobot's motor modules installed: no
// network, no first-run install. Without it the page falls back to plain Debian and installs over the network.
const IMAGE = here("../distros/webrobot.erofs"), FALLBACK = here("../distros/debian.erofs");
const params = new URLSearchParams(location.search);

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

// ---- terminal output ---------------------------------------------------------------------------------------
const term = $("term");
const stripAnsi = (s) => s.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, "").replace(/\r(?!\n)/g, "");
// a Python traceback line in one of the student's files: File "/home/user/ws/my/x.py", line 12
const TRACE = /File "(?:[^"]*\/)?ws\/((?:lessons|my)\/[^"]+)", line (\d+)/;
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
}
const say = (m) => print(`\n▶ ${m}\n`, "#58a6ff");
$("clearTerm").onclick = () => { term.textContent = ""; };

// ---- state: top badge and status bar -------------------------------------------------------------------------
function state(text, kind = "") {
  const b = $("state"); b.textContent = text; b.className = `badge ${kind}`;
  $("ledLinux").className = `led ${kind}`;
  $("sbLinux").textContent = vm ? `Linux: ${text}` : text;
}

// ---- boot progress: which stage, how long each took, and what the installer is doing right now -------------
// The stages are real ones (the page's own steps and the "@@step" marks of the guest setup); nothing is estimated.
// The time of the last complete boot on this browser is remembered, so the page can say what to expect.
const STEPS = [
  ["robot", "로봇 연결"],
  ["boot", "Linux 부팅"],
  ["apt-update", "패키지 목록 받기"],
  ["apt-install", "Python · socat 설치"],
  ["pip", "Feetech SDK 설치"],
  ["bridge", "/dev/ttyACM0 연결"],
];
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

// ---- arm model fed from the traffic tap -------------------------------------------------------------------
const joints = new Map(SO101_JOINTS.map((n, k) => [k + 1, { name: n, pos: 2048 }]));
const toDev = new FrameParser(), toGuest = new FrameParser();
let pendingRead = null;   // { addr, len } of the last read the guest asked for
function tap(dir, bytes) {
  if (dir === "toDevice") {
    for (const f of toDev.feed(bytes)) {
      if (f.code === INST.SYNC_READ || f.code === INST.READ) pendingRead = { addr: f.params[0], len: f.params[1] };
    }
  } else {
    for (const f of toGuest.feed(bytes)) {
      if (pendingRead?.addr === STS.Present_Position[0] && f.params.length === 2 && joints.has(f.id)) {
        joints.get(f.id).pos = f.params[0] | (f.params[1] << 8);
      }
    }
  }
}

// ---- the 3D view and the joint table -------------------------------------------------------------------------
// With the simulator the pose comes straight from its servos; with a real arm from the traffic tap above, i.e.
// the positions the guest's program read. The view is loaded on its own, so a browser without WebGL still works.
const toDeg = (steps) => ((steps - 2048) / 4096) * 360;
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
const simServo = (id) => port?.servos?.get(id);
// Hand-guiding the simulator: with torque off a slider moves the joint, as a hand moves a real arm's.
for (const s of sliders) {
  s.oninput = () => {
    const sv = simServo(Number(s.dataset.id));
    if (!sv || sv.mem[STS.Torque_Enable[0]]) return;
    sv.pos = Number(s.value);
    sv.put("Present_Position", sv.pos); sv.put("Goal_Position", sv.pos);
  };
}
function updateJoints() {
  const deg = [];
  for (const [id, j] of joints) {
    const sv = simServo(id);
    const steps = sv ? Math.round(sv.pos) : j.pos;
    deg.push(toDeg(steps));
    const s = sliders[id - 1];
    if (sv) {
      const locked = !!sv.mem[STS.Torque_Enable[0]];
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
splitter($("gutterX"), { axis: "x", cssVar: "--left", def: 42, min: 18, max: 75,
  measure: (e) => { const r = $("layout").getBoundingClientRect(); return ((e.clientX - r.left - 8) / (r.width - 16)) * 100; } });
splitter($("gutterY"), { axis: "y", cssVar: "--term", def: 34, min: 12, max: 75,
  measure: (e) => { const r = $("ide").getBoundingClientRect(); return ((r.bottom - e.clientY) / r.height) * 100; } });
$("toggleExplorer").onclick = () => { $("ide").classList.toggle("noExplorer"); store.set("webrobot.noExplorer", $("ide").classList.contains("noExplorer")); };
if (store.get("webrobot.noExplorer", false)) $("ide").classList.add("noExplorer");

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
  if (!l) { card.hidden = true; return; }
  card.hidden = !store.get("webrobot.showCard", true);
  const k = LESSONS.indexOf(l), level = k < 3 ? "기초" : k < 6 ? "응용" : "심화";
  const unavailable = l.needs === "lerobot" && vm && !hasLeRobot;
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

function openFile(p, { errorLine } = {}) {
  if (!ws.exists(p)) return;
  if (!ws.openTabs.includes(p)) ws.openTabs.push(p);
  ws.active = p; ws.save();
  editor?.open(p, ws.read(p));
  renderTabs(); renderExplorer(); renderLessonCard(); updateSaved();
  if (errorLine) editor?.gotoError(errorLine);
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
let vm = null, bridge = null, port = null, running = null, hasLeRobot = false, source = null, booting = null;
// onLine(line): called for every complete line of output; return false to keep that line out of the terminal.
async function run(cmd, { user, label, onLine } = {}) {
  print(`$ ${label ?? cmd}\n`, "#8b949e");
  const p = running = await vm.spawn("sh", ["-c", cmd], { pty: false, ...(user ? { user } : {}) });
  const pump = async (s, color) => {
    const r = s.getReader(), d = new TextDecoder();
    let rest = "";
    for (;;) {
      const { value, done: end } = await r.read();
      if (end) break;
      const text = d.decode(value, { stream: true });
      const lines = (rest + text).split("\n"); rest = lines.pop();
      for (const line of lines) if (!onLine || onLine(stripAnsi(line)) !== false) print(line + "\n", color ?? (onLine ? "#6e7681" : undefined));
    }
    if (rest && (!onLine || onLine(stripAnsi(rest)) !== false)) print(rest + "\n", color ?? (onLine ? "#6e7681" : undefined));
  };
  await Promise.all([pump(p.stdout), pump(p.stderr, "#f0883e")]);
  return (p.ended ?? p.exited)?.catch?.(() => null) ?? null;
}

// One program at a time: /dev/ttyACM0 is one serial line, and two programs on it read each other's replies.
// While one runs, ▶ and the command line are off and ■ is on; they come back when it ends.
let busy = false, stopped = false;
async function runExclusive(cmd, opts) {
  if (busy) return null;
  busy = true; stopped = false;
  for (const id of ["runFile", "line"]) $(id).disabled = true;
  $("cmd").querySelector("button").disabled = true;
  $("stopFile").disabled = false;
  state("실행 중", "warn");
  const t0 = performance.now();
  try { return await run(cmd, opts); }
  catch (e) { print(`\n${e.stack || e}\n`, "#f85149"); return null; }
  finally {
    running = null; busy = false;
    $("stopFile").disabled = true;
    $("runFile").disabled = false;
    if (source) { $("line").disabled = false; $("cmd").querySelector("button").disabled = false; }
    state("준비 완료", "ok");
    lastRunSeconds = (performance.now() - t0) / 1000;
  }
}
let lastRunSeconds = 0;
const stop = () => { if (running) { stopped = true; try { running.kill("SIGINT"); } catch {} } };
$("stopFile").onclick = stop;

async function runFile() {
  if (busy) return;
  const p = ws.active;
  if (!p) return say("실행할 파일을 탐색기에서 여세요.");
  if (!vm) { if (!(await boot())) return; }
  if (source === "device") return say("기타 장치 모드에서는 레슨 대신 터미널에서 직접 실행하세요. 예: cd ~/ws/my && python3 파일.py");
  const l = lessonOf(p), real = source === "serial";
  if (l?.needs === "lerobot" && !hasLeRobot) return say("이 레슨은 WebRobot 이미지(LeRobot 포함)에서만 실행됩니다.");
  if (real && (l ? l.moves : true) && !confirm("실제 로봇팔이 움직일 수 있습니다. 각 관절은 시작 자세에서 최대 ±25°까지만, 절반 속도로 움직이고 끝나면 처음 자세로 돌아가 힘을 풉니다.\n\n팔 주변을 비웠나요?")) return;
  editor?.clearError();
  view?.clearTrail(); view?.clearCloud(); view?.setTargets([]); showBanner("");
  view?.setTrailMode("fade");                                              // each run draws its own path
  const [dir, name] = p.split("/");
  const sync = ws.syncScript();
  // exec: python replaces the shell, so ■ 정지 (SIGINT) reaches it and `with Arm()` still parks the arm
  let errAt = null;
  const end = await runExclusive(`${sync} && cd ~/ws/${dir} && exec env PYTHONPATH=$HOME/ws/lessons WEBROBOT_REAL=${real ? 1 : 0} python3 -u ${name}`, {
    label: `python3 ${p}${ws.edited(p) ? "   (수정한 코드)" : ""}`,
    onLine: (line) => {
      // so101.view(): "@@view clear | reset | trail rainbow|fade|off | cloud VOX X0 Y0 Z0 BASE64 | cloud off |
      // targets x,y,z;x,y,z | target K idle|next|hit|miss | banner TITLE|BIG|SMALL" steers the 3D view; not shown in
      // the terminal
      const v = line.match(/^@@view (\w+)(?: (.*))?/);
      if (v) {
        const arg = (v[2] || "").trim();
        if (v[1] === "clear") view?.clearTrail();
        else if (v[1] === "reset") view?.resetScene();
        else if (v[1] === "trail") view?.setTrailMode(arg);
        else if (v[1] === "targets") view?.setTargets(arg ? arg.split(";").map((p) => p.split(",").map(Number)) : []);
        else if (v[1] === "target") { const [k, state] = arg.split(" "); view?.markTarget(+k, state); }
        else if (v[1] === "banner") showBanner(arg);
        else if (v[1] === "cloud") {
          const [vox, x0, y0, z0, data] = arg.split(" ");
          if (!data) view?.clearCloud();
          else {
            const b = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
            view?.setCloud({ vox: +vox, origin: [+x0, +y0, +z0], voxels: b });
          }
        }
        return false;
      }
      const m = line.match(TRACE); if (m && ws.exists(m[1])) errAt = { path: m[1], line: Number(m[2]) };
      return true;
    },
  });
  ws.markSynced();
  const code = end?.type === "exit" ? end.code : null;
  const ok = code === 0;
  $("sbRun").innerHTML = `${ok ? "✓" : stopped ? "■" : "✕"} ${esc(p.split("/")[1])} · ${stopped ? "정지함" : ok ? "성공" : `오류 (종료 코드 ${code ?? "?"})`} · ${lastRunSeconds.toFixed(1)}초`;
  $("sbRun").style.color = ok ? "var(--ok)" : stopped ? "var(--dim)" : "var(--bad)";
  if (ok && l) { done.add(p); store.set("webrobot.done", [...done]); renderExplorer(); renderLessonCard(); }
  if (!ok && !stopped) {
    if (errAt) { print(`\n↑ 오류 위치: ${errAt.path} ${errAt.line}번째 줄 (빨간 링크를 누르면 이동)\n`, "#ff7b72"); if (errAt.path === ws.active) editor?.gotoError(errAt.line); }
  }
}
$("runFile").onclick = runFile;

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
  await runExclusive(`${ws.syncScript()} && cd ~/ws && ${c}`, { label: c });
  ws.markSynced();
  $("line").focus();
};

// global shortcuts (the editor has its own for when it has the focus)
document.addEventListener("keydown", (e) => {
  if (e.defaultPrevented) return;              // the editor handled it
  if (e.key === "F5" && !e.shiftKey) { e.preventDefault(); runFile(); }
  else if (e.key === "F5" && e.shiftKey) { e.preventDefault(); stop(); }
});

// ---- boot: connect the robot, start Linux, bridge /dev/ttyACM0 -------------------------------------------------
$("source").onchange = () => {
  $("baud").hidden = $("source").value !== "device";
  $("welcomeStart").textContent = { sim: "▶ 시뮬레이터로 시작하기", serial: "▶ 실제 SO-101 연결하고 시작하기", device: "▶ USB 장치 연결하고 시작하기" }[$("source").value];
  $("sbDevice").textContent = `장치: ${$("source").selectedOptions[0].textContent.split(" (")[0]}`;
};
$("source").onchange();

// "serial": an SO-101 (Feetech bus at 1 Mbps). "device": any USB serial device (Arduino, ESP32, a drone's flight
// controller...) at the chosen speed: the bridge only carries bytes, so it is /dev/ttyACM0 in Linux all the same.
async function openRobot(src) {
  if (src === "serial" || src === "device") {
    if (!("serial" in navigator)) throw new Error("이 브라우저에는 Web Serial이 없습니다(Chrome·Edge 필요, HTTPS 또는 localhost 주소).");
    const p = await navigator.serial.requestPort();
    await p.open({ baudRate: src === "serial" ? 1_000_000 : Number($("baud").value), bufferSize: 4096 });
    return p;
  }
  const p = new SimSerialPort({ latencyMs: 1 });
  await p.open();
  return p;
}

function boot() { return (booting ??= doBoot().finally(() => { if (!vm) booting = null; })); }
async function doBoot() {
  $("boot").disabled = true; $("source").disabled = true; $("welcomeStart").disabled = true;
  $("runFile").disabled = true; $("runFile").textContent = "⏳ 준비 중";      // ▶ waits for the boot it started
  let installed = false;
  try {
    const src = $("source").value;
    state("로봇 연결 중", "warn");
    port = await openRobot(src);           // Web Serial asks for the device here, on the click (no await before it)
    $("welcome").hidden = true;
    progress.begin(); progress.start("robot");
    say(`장치: ${{ serial: "SO-101 (Web Serial)", device: `USB 시리얼 장치 ${$("baud").value} bps`, sim: "시뮬레이터 SO-101" }[src]} (USB ${JSON.stringify(port.getInfo?.() ?? {})})`);

    state("Linux 부팅 중", "warn"); progress.start("boot");
    const fetchAll = async (dir, names) => Object.fromEntries(await Promise.all(names.map(async (f) =>
      [f, await (await fetch(here(`../guest/${dir}${f}`))).text()])));
    const files = { ...(await fetchAll("", GUEST_FILES)), lessons: await fetchAll("lessons/", LESSON_FILES) };
    const prebuilt = !params.has("debian") && (await fetch(IMAGE, { method: "HEAD" }).then((r) => r.ok, () => false));
    const useNet = !prebuilt || params.has("net");   // ?net: the guest gets the network (pip, apt) via a Wisp proxy
    progress.prebuilt(prebuilt);
    progress.activity(prebuilt ? "WebRobot 이미지(Debian + Python + LeRobot)를 읽고 커널을 시작합니다" : "Debian 이미지를 읽고 커널을 시작합니다");
    const t0 = performance.now();
    const kernel = await createKernel({
      distro: prebuilt ? IMAGE : FALLBACK,
      ...(useNet ? { net: wispBackend(params.get("wisp") ? [params.get("wisp")] : DEFAULT_WISP_SERVERS) } : {}),
      disks: [{ kind: "data", template: "bundled" }],   // persistent (IndexedDB): the user's files and installs stay
      mounts: { "/work": files },
      memoryMiB: 1024,
      // the browser's WebGPU as a Vulkan device in the guest (lesson 10); nothing loads until a Vulkan program starts
      ...(navigator.gpu ? { vk: true } : {}),
    });
    say(`${prebuilt ? "WebRobot 이미지(Debian 13 + Python + LeRobot)" : "Debian"} 부팅 ${Math.round(performance.now() - t0)} ms` +
      (useNet ? " · 네트워크 켜짐" : " · 네트워크 없음(필요 없음)") +
      (navigator.gpu ? " · WebGPU 있음 (리눅스에서 Vulkan GPU로 보임)" : " · 이 브라우저는 WebGPU 없음"));
    vm = kernel;

    state(prebuilt ? "패키지 확인 중" : "패키지 준비 중", "warn");
    if (!prebuilt) say("기본 Debian: python3, pyserial, socat, feetech-servo-sdk를 설치합니다 (첫 실행만 1~2분)");
    // The setup marks its stages with "@@step <name>" lines; everything else it prints is shown as the current
    // activity and, dimmed, in the terminal.
    await run(GUEST_SETUP, {
      user: "root",
      label: prebuilt ? "check: python3, pyserial, socat, Feetech SDK" : "sudo sh guest-setup (apt: python3 python3-serial socat; pip: feetech-servo-sdk)",
      onLine: (line) => {
        const m = line.match(/^@@step (\S+)/);
        if (!m) { progress.activity(line); return true; }
        if (m[1] === "installed") {
          progress.finish();
          for (const id of ["apt-update", "apt-install", "pip"]) progress.skip(id, prebuilt ? "이미지에 들어 있음" : "설치돼 있음");
        } else if (m[1] === "configure") {
          progress.finish();
        } else {
          installed = true; progress.start(m[1]);
        }
        return false;                         // marks are not shown in the terminal
      },
    });

    state("브리지 연결 중", "warn"); progress.start("bridge");
    progress.activity("리눅스 안에 /dev/ttyACM0를 만들고 로봇과 잇습니다");
    bridge = await startSerialBridge(vm, port, { log: (m) => say(m), onTraffic: tap });
    setInterval(() => {
      const s = bridge.stats, sim = port.stats;
      $("stats").textContent = `bridge  to device ${s.toDevice} B   to guest ${s.toGuest} B   connections ${s.connections}` +
        (sim ? `   simulator packets ${sim.packets}` : "");
    }, 500);

    progress.end(true, installed);
    source = src; hasLeRobot = prebuilt;
    state("준비 완료", "ok");
    $("boot").textContent = "✓ 연결됨";
    $("line").disabled = false; $("cmd").querySelector("button").disabled = false;
    $("source3d").textContent = { sim: "시뮬레이터", serial: "실제 SO-101", device: "기타 장치" }[src];
    renderLessonCard();
    if (src === "device") say("기타 장치: /dev/ttyACM0 를 Python(pyserial)이나 리눅스 명령으로 쓰세요. 예: python3 -c \"import serial; s=serial.Serial('/dev/ttyACM0'); print(s.readline())\"");
    else say("준비 완료. 왼쪽 탐색기에서 레슨을 고르고 ▶ 실행(F5)을 누르세요. 코드를 고쳐서 다시 실행해도 됩니다.");
    window.h3 = { vm, bridge, port };          // for the console and automated tests
    return true;
  } catch (e) {
    if (!$("progress").hidden) progress.end(false);
    state("오류", "bad"); print(`\n${e.stack || e}\n`, "#f85149");
    if (/No port selected|requestPort/.test(String(e))) say("장치를 고르지 않았습니다. 시뮬레이터로 시작하거나 다시 시도하세요.");
    $("boot").disabled = false; $("source").disabled = false; $("welcomeStart").disabled = false;
    vm = null;
    return false;
  } finally {
    $("runFile").disabled = false; $("runFile").textContent = "▶ 실행";
  }
}
$("boot").onclick = () => boot();
$("welcomeStart").onclick = () => boot();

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
    onRun: runFile, onStop: stop,
    onCursor: (line, col) => { $("sbCursor").textContent = `줄 ${line}, 칸 ${col}`; },
  });
  window.webrobotEditor = editor;
} catch (e) {
  print(`편집기를 불러오지 못했습니다: ${e}\n`, "#f85149");
}
// ?lesson=N (from the student guide, learn.html): open lesson N
const asked = LESSONS[Number(params.get("lesson")) - 1];
openFile(asked ? `lessons/${asked.file}` : ws.active ?? ws.openTabs[0]);
