// The browser page: boot Debian in unkernel, attach the SO-101 (Web Serial, or the simulator) as /dev/ttyACM0,
// and run Python programs in the guest that move the arm. The arm drawing is fed from the bridge's traffic tap,
// so it shows what the guest's program reads, with a real arm as with the simulator.
import { createKernel, wispBackend, DEFAULT_WISP_SERVERS } from "../unkernel/web.mjs";
import { SimSerialPort, SO101_JOINTS } from "../src/so101-sim.mjs";
import { startSerialBridge, GUEST_SETUP } from "../src/bridge.mjs";
import { FrameParser, INST, STS } from "../src/feetech.mjs";
import { LESSONS } from "./lessons.mjs";

// Paths relative to this module, so the page works from any directory (a dev server, GitHub Pages, a USB stick).
const here = (p) => new URL(p, import.meta.url).href;
const GUEST_FILES = ["so101_check.py", "wave.py", "lerobot_bus.py"];
const LESSON_FILES = ["so101.py", ...LESSONS.map((l) => l.file)];   // mounted at /work/lessons
// The prebuilt image has Python, pyserial, socat, the Feetech SDK and LeRobot's motor modules installed: no
// network, no first-run install. Without it the page falls back to plain Debian and installs over the network.
const IMAGE = here("../distros/webrobot.erofs"), FALLBACK = here("../distros/debian.erofs");
const params = new URLSearchParams(location.search);

const $ = (id) => document.getElementById(id);
const term = $("term");
const dec = new TextDecoder();
const stripAnsi = (s) => s.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, "").replace(/\r(?!\n)/g, "");
function print(text, cls) {
  const atEnd = term.scrollTop + term.clientHeight >= term.scrollHeight - 4;
  const span = document.createElement("span");
  if (cls) span.style.color = cls;
  span.textContent = stripAnsi(text);
  term.append(span);
  if (atEnd) term.scrollTop = term.scrollHeight;
}
const say = (m) => print(`\n▶ ${m}\n`, "#58a6ff");
function state(text, kind = "") { const b = $("state"); b.textContent = text; b.className = `badge ${kind}`; }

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
    $("progress").hidden = false;
    this.t0 = performance.now(); this.at = {}; this.current = null;
    let last = null;
    try { last = JSON.parse(localStorage.getItem("webrobot.lastBoot")); } catch {}
    $("phint").textContent = last
      ? `지난번에는 ${last.seconds}초 걸렸습니다${last.installed ? " (패키지를 새로 설치함)" : " (설치된 패키지를 그대로 씀)"}.`
      : "처음에는 패키지를 받아 설치하느라 1~2분쯤 걸립니다. 한 번 설치하면 다음부터는 몇 초입니다.";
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
  // start a stage; the one before it is finished with its time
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
  // with the prebuilt image nothing is installed: say so, unless a time from an earlier boot is already shown
  prebuilt(yes) {
    let last = null;
    try { last = JSON.parse(localStorage.getItem("webrobot.lastBoot")); } catch {}
    if (yes && !last) $("phint").textContent = "Python과 LeRobot이 들어 있는 이미지를 씁니다. 설치 단계는 건너뜁니다.";
  },
  activity(line) { const s = line.trim(); if (s) $("pact").textContent = s; },
  end(ok, installed) {
    clearInterval(this.timer);
    const seconds = Math.round((performance.now() - this.t0) / 1000);
    if (ok) {
      this.finish();
      $("ptitle").textContent = "준비 완료";
      $("ptotal").textContent = `모두 ${seconds}초`;
      $("pact").textContent = "";
      $("phint").textContent = "위의 단계별 실습에서 ▶ 실행을 누르거나, 아래 입력창에 리눅스 명령을 넣으세요.";
      try { localStorage.setItem("webrobot.lastBoot", JSON.stringify({ seconds, installed })); } catch {}
      // after a few seconds the box shrinks to its title line, to leave the room to the lesson and the terminal
      setTimeout(() => $("progress").classList.add("compact"), 4000);
    } else {
      if (this.current) this.mark(this.current, "fail", "✕");
      $("ptitle").textContent = "멈췄습니다";
      $("phint").textContent = "아래 터미널의 마지막 줄을 확인하세요. 1번을 다시 누르면 처음부터 시도합니다.";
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
// With the simulator the pose comes straight from its servos (smooth, whatever the program reads); with a real arm
// from the traffic tap above, i.e. the positions the guest's program read. The view is loaded on its own, so a
// browser without WebGL still gets the rest of the page.
const toDeg = (steps) => ((steps - 2048) / 4096) * 360;
let view = null;
import("./arm3d.mjs").then(({ createArm3D }) => { view = createArm3D($("view")); window.webrobotView = view; })
  .catch((e) => { $("viewFail").style.display = "flex"; console.error("3D view:", e); });
$("clearTrail").onclick = () => view?.clearTrail();
$("resetScene").onclick = () => view?.resetScene();
$("resetCam").onclick = () => view?.resetCamera();

$("joints").innerHTML = [...joints].map(([id, j]) =>
  `<tr><td>${id}</td><td>${j.name}</td><td class="s"><input type="range" min="0" max="4095" value="2048" data-id="${id}" disabled></td>` +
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
      if (s.disabled !== locked) s.disabled = locked;
      if (document.activeElement !== s || locked) s.value = steps;
    }
    document.querySelector(`[data-steps="${id}"]`).textContent = steps;
    document.querySelector(`[data-deg="${id}"]`).textContent = `${toDeg(steps).toFixed(1)}°`;
  }
  if (view) {
    view.setJoints(deg);
    const { tip, cube } = view.state;
    $("tipInfo").textContent = `끝점 x ${tip.x.toFixed(1)}  y ${tip.y.toFixed(1)}  z ${tip.z.toFixed(1)} cm` +
      (cube.held ? "  · 물체 잡음" : cube.onTarget ? "  · ✓ 목표 도착" : "");
  }
}
setInterval(updateJoints, 33);

// ---- running programs in the guest, streamed into the terminal ----------------------------------------------
let vm = null, bridge = null, port = null, running = null;
// onLine(line): called for every complete line of output; return false to keep that line out of the terminal.
async function run(cmd, { user, label, onLine } = {}) {
  print(`$ ${label ?? cmd}\n`, "#8b949e");
  const p = running = await vm.spawn("sh", ["-c", cmd], { pty: false, ...(user ? { user } : {}) });
  const pump = async (s, color) => {
    const r = s.getReader(), d = new TextDecoder();
    let rest = "";
    for (;;) {
      const { value, done } = await r.read();
      if (done) break;
      const text = d.decode(value, { stream: true });
      if (!onLine) { print(text, color); continue; }
      const lines = (rest + text).split("\n"); rest = lines.pop();
      for (const line of lines) if (onLine(stripAnsi(line)) !== false) print(line + "\n", color ?? "#6e7681");
    }
    if (onLine && rest && onLine(stripAnsi(rest)) !== false) print(rest + "\n", color ?? "#6e7681");
  };
  await Promise.all([pump(p.stdout), pump(p.stderr, "#f0883e")]);
  return p.exited ?? p.ended;
}

// One program at a time: /dev/ttyACM0 is one serial line, and two programs on it read each other's replies
// (a double click once ran so101_check.py twice and one of them got a cut reply). While one runs, the buttons and
// the command line are off; they come back when it ends.
let actions = [], busy = false;
async function runExclusive(cmd, opts) {
  if (busy) return;
  busy = true;
  const ids = actions.filter((id) => !$(id).disabled);
  for (const id of ids) $(id).disabled = true;
  $("cmd").querySelector("button").disabled = true;
  $("stopLesson").disabled = false;
  state("실행 중", "warn");
  try { return await run(cmd, opts); }
  catch (e) { print(`\n${e.stack || e}\n`, "#f85149"); }
  finally {
    running = null;
    $("stopLesson").disabled = true;
    for (const id of ids) $(id).disabled = false;
    $("cmd").querySelector("button").disabled = false;
    state("준비 완료", "ok");
    busy = false;
    if (!$("line").disabled) $("line").focus();
  }
}

$("source").onchange =() => { $("baud").hidden = $("source").value !== "device"; };

// "serial": an SO-101 (Feetech bus at 1 Mbps). "device": any USB serial device (Arduino, ESP32, a drone's flight
// controller...) at the chosen speed: the bridge only carries bytes, so it is /dev/ttyACM0 in Linux all the same.
async function openRobot(source) {
  if (source === "serial" || source === "device") {
    if (!("serial" in navigator)) throw new Error("이 브라우저에는 Web Serial이 없습니다(Chrome·Edge 필요, HTTPS 또는 localhost 주소).");
    const p = await navigator.serial.requestPort();
    await p.open({ baudRate: source === "serial" ? 1_000_000 : Number($("baud").value), bufferSize: 4096 });
    return p;
  }
  const p = new SimSerialPort({ latencyMs: 1 });
  await p.open();
  return p;
}

$("boot").onclick = async () => {
  $("boot").disabled = true; $("source").disabled = true;
  let installed = false;
  try {
    const source = $("source").value;
    state("로봇 연결 중", "warn");
    port = await openRobot(source);           // Web Serial asks for the device here, on the click (no await before it)
    progress.begin(); progress.start("robot");
    say(`장치: ${{ serial: "SO-101 (Web Serial)", device: `USB 시리얼 장치 ${$("baud").value} bps`, sim: "시뮬레이터 SO-101" }[source]} (USB ${JSON.stringify(port.getInfo?.() ?? {})})`);

    state("Linux 부팅 중", "warn"); progress.start("boot");
    const fetchAll = async (dir, names) => Object.fromEntries(await Promise.all(names.map(async (f) =>
      [f, await (await fetch(here(`../guest/${dir}${f}`))).text()])));
    const files = { ...(await fetchAll("", GUEST_FILES)), lessons: await fetchAll("lessons/", LESSON_FILES) };
    const prebuilt = !params.has("debian") && (await fetch(IMAGE, { method: "HEAD" }).then((r) => r.ok, () => false));
    const useNet = !prebuilt || params.has("net");   // ?net: the guest gets the network (pip, apt) via a Wisp proxy
    progress.prebuilt(prebuilt);
    progress.activity(prebuilt ? "WebRobot 이미지(Debian + Python + LeRobot)를 읽고 커널을 시작합니다" : "Debian 이미지를 읽고 커널을 시작합니다");
    const t0 = performance.now();
    vm = await createKernel({
      distro: prebuilt ? IMAGE : FALLBACK,
      ...(useNet ? { net: wispBackend(params.get("wisp") ? [params.get("wisp")] : DEFAULT_WISP_SERVERS) } : {}),
      disks: [{ kind: "data", template: "bundled" }],   // persistent (IndexedDB): the user's files and installs stay
      mounts: { "/work": files },
      memoryMiB: 1024,
    });
    say(`${prebuilt ? "WebRobot 이미지(Debian 13 + Python + LeRobot)" : "Debian"} 부팅 ${Math.round(performance.now() - t0)} ms` +
      (useNet ? " · 네트워크 켜짐" : " · 네트워크 없음(필요 없음)"));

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
        (sim ? `\nsimulator packets ${sim.packets}` : "");
    }, 500);

    progress.end(true, installed);
    state("준비 완료", "ok");
    // the SO-101 programs only make sense on a Feetech bus; any device gets the terminal and /dev/ttyACM0
    // LeRobot is in the prebuilt image only
    hasLeRobot = prebuilt;
    actions = source === "device" ? ["line"] : ["runLesson", "line"];
    for (const id of actions) $(id).disabled = false;
    showLesson(currentLesson);
    $("source3d").textContent = { sim: "시뮬레이터", serial: "실제 SO-101", device: "기타 장치" }[source];
    if (source === "device") say("기타 장치: /dev/ttyACM0 를 Python(pyserial)이나 리눅스 명령으로 쓰세요. 예: python3 -c \"import serial; s=serial.Serial('/dev/ttyACM0'); print(s.readline())\"");
    $("cmd").querySelector("button").disabled = false;
    say(source === "device" ? "준비 완료." : "준비 완료. 단계별 실습에서 레슨을 고르고 ▶ 실행을 누르세요. 코드를 고쳐서 다시 실행해도 됩니다.");
    window.h3 = { vm, bridge, port };          // for the console and automated tests
  } catch (e) {
    if (!$("progress").hidden) progress.end(false);
    state("오류", "warn"); print(`\n${e.stack || e}\n`, "#f85149");
    $("boot").disabled = false; $("source").disabled = false;
  }
};

// ---- lessons: pick one, read and edit its code, run it in the guest ------------------------------------------
// The code in the editor is what runs: it is written to ~/lessons/<file> in the guest (the data disk) and run
// with the helper so101.py from /work/lessons. Edits are kept in this browser (localStorage) until "원래 코드".
const original = {};
let currentLesson = Number(localStorage.getItem("webrobot.lesson") || 0) || 0, hasLeRobot = false;
const lessonKey = (l) => `webrobot.code.${l.file}`;
async function lessonCode(l) {
  original[l.file] ??= await (await fetch(here(`../guest/lessons/${l.file}`))).text();
  return localStorage.getItem(lessonKey(l)) ?? original[l.file];
}
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
$("lessonTabs").innerHTML = LESSONS.map((l, k) =>
  `<button data-k="${k}" title="${esc(l.title)}"><span class="n">${k + 1}</span>${esc(l.short)}</button>`).join("");
for (const b of $("lessonTabs").querySelectorAll("button")) b.onclick = () => showLesson(Number(b.dataset.k));
async function showLesson(k) {
  currentLesson = k = Math.max(0, Math.min(LESSONS.length - 1, k));
  localStorage.setItem("webrobot.lesson", String(k));
  const l = LESSONS[k];
  for (const b of $("lessonTabs").querySelectorAll("button")) b.classList.toggle("on", Number(b.dataset.k) === k);
  const unavailable = l.needs === "lerobot" && vm && !hasLeRobot;
  $("lessonCard").innerHTML = `<h3>${k + 1}. ${esc(l.title)}</h3><p>${esc(l.goal)}</p>` +
    `<div class="tags">${l.tags.map((t) => `<span>${esc(t)}</span>`).join("")}${l.moves ? '<span style="color:#f0883e;border-color:#f0883e66">팔이 움직임</span>' : '<span>읽기만 함</span>'}</div>` +
    `<p class="try">도전: ${esc(l.try)}</p>` + (unavailable ? `<p style="color:#f85149">이 레슨은 WebRobot 이미지(LeRobot 포함)에서만 실행됩니다.</p>` : "");
  $("editor").value = await lessonCode(l);
  updateFileLabel();
}
function updateFileLabel() {
  const l = LESSONS[currentLesson];
  const edited = original[l.file] !== undefined && $("editor").value !== original[l.file];
  $("lessonFile").textContent = `~/lessons/${l.file}${edited ? " · 수정함" : ""}`;
}
$("editor").oninput = () => { localStorage.setItem(lessonKey(LESSONS[currentLesson]), $("editor").value); updateFileLabel(); };
$("editor").onkeydown = (e) => {      // Tab indents with four spaces, as Python wants
  if (e.key !== "Tab") return;
  e.preventDefault();
  const t = e.target, s = t.selectionStart;
  t.setRangeText("    ", s, t.selectionEnd, "end");
  t.dispatchEvent(new Event("input"));
};
$("resetLesson").onclick = () => {
  const l = LESSONS[currentLesson];
  if ($("editor").value !== original[l.file] && !confirm("고친 코드를 버리고 원래 코드로 되돌릴까요?")) return;
  localStorage.removeItem(lessonKey(l));
  showLesson(currentLesson);
};
$("runLesson").onclick = () => {
  const l = LESSONS[currentLesson], real = $("source").value === "serial";
  if (l.needs === "lerobot" && !hasLeRobot) return say("이 레슨은 WebRobot 이미지(LeRobot 포함)에서만 실행됩니다.");
  if (real && l.moves && !confirm(`실제 로봇팔이 움직입니다. 각 관절은 시작 자세에서 최대 ±25°까지만, 절반 속도로 움직이고 끝나면 처음 자세로 돌아가 힘을 풉니다.\n\n팔 주변을 비웠나요?`)) return;
  const b64 = btoa(String.fromCharCode(...new TextEncoder().encode($("editor").value)));
  view?.clearTrail();                 // each run draws its own path
  // exec: python replaces the shell, so ■ 정지 (SIGINT) reaches it and `with Arm()` still parks the arm
  return runExclusive(`mkdir -p ~/lessons && cd ~/lessons && printf %s '${b64}' | base64 -d > ${l.file} && ` +
    `exec env PYTHONPATH=/work/lessons WEBROBOT_REAL=${real ? 1 : 0} python3 -u ${l.file}`,
  { label: `python3 ${l.file}${$("editor").value !== original[l.file] ? "   (수정한 코드)" : ""}` });
};
$("stopLesson").onclick = () => { try { running?.kill("SIGINT"); } catch {} };
showLesson(currentLesson);
$("cmd").onsubmit = (e) => { e.preventDefault(); const c = $("line").value.trim(); if (c) { $("line").value = ""; runExclusive(c); } };
