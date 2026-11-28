// The browser page: boot Debian in unkernel, attach the SO-101 (Web Serial, or the simulator) as /dev/ttyACM0,
// and run Python programs in the guest that move the arm. The arm drawing is fed from the bridge's traffic tap,
// so it shows what the guest's program reads, with a real arm as with the simulator.
import { createKernel, wispBackend, DEFAULT_WISP_SERVERS } from "../unkernel/web.mjs";
import { SimSerialPort, SO101_JOINTS } from "../src/so101-sim.mjs";
import { startSerialBridge, GUEST_SETUP } from "../src/bridge.mjs";
import { FrameParser, INST, STS } from "../src/feetech.mjs";

// Paths relative to this module, so the page works from any directory (a dev server, GitHub Pages, a USB stick).
const here = (p) => new URL(p, import.meta.url).href;
const GUEST_FILES = ["so101_check.py", "wave.py", "lerobot_bus.py"];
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
      $("phint").textContent = "2번·3번 버튼이나 아래 입력창으로 리눅스 명령을 실행하세요.";
      try { localStorage.setItem("webrobot.lastBoot", JSON.stringify({ seconds, installed })); } catch {}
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

function drawArm() {
  const deg = (id) => ((joints.get(id).pos - 2048) / 4096) * 360;
  const rad = (d) => (d * Math.PI) / 180;
  // side view: shoulder_lift, elbow_flex, wrist_flex chained; pan shown as a top-view dial
  let x = 0, y = 0, a = -90;
  const pts = [[x, y]];
  for (const [id, len] of [[2, 110], [3, 100], [4, 55]]) {
    a += deg(id);
    x += len * Math.cos(rad(a)); y += len * Math.sin(rad(a));
    pts.push([x, y]);
  }
  const grip = Math.max(4, 14 + deg(6) / 6);
  const pan = deg(1), roll = deg(5);
  $("arm").innerHTML = `
    <line x1="-200" y1="0" x2="200" y2="0" stroke="#30363d"/>
    <rect x="-28" y="0" width="56" height="18" rx="4" fill="#21262d"/>
    <polyline points="${pts.map((p) => p.join(",")).join(" ")}" fill="none" stroke="#58a6ff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>
    ${pts.map(([px, py]) => `<circle cx="${px}" cy="${py}" r="7" fill="#e6edf3"/>`).join("")}
    <g transform="translate(${x},${y}) rotate(${a})">
      <line x1="0" y1="${-grip}" x2="26" y2="${-grip}" stroke="#d29922" stroke-width="6" stroke-linecap="round"/>
      <line x1="0" y1="${grip}" x2="26" y2="${grip}" stroke="#d29922" stroke-width="6" stroke-linecap="round"/>
    </g>
    <g transform="translate(170,-190)">
      <circle r="26" fill="none" stroke="#30363d"/><line x1="0" y1="0" x2="${22 * Math.cos(rad(pan - 90))}" y2="${22 * Math.sin(rad(pan - 90))}" stroke="#3fb950" stroke-width="4"/>
      <text y="44" text-anchor="middle" fill="#8b949e" font-size="11">pan</text>
    </g>
    <g transform="translate(110,-190)">
      <circle r="18" fill="none" stroke="#30363d"/><line x1="0" y1="0" x2="${15 * Math.cos(rad(roll))}" y2="${15 * Math.sin(rad(roll))}" stroke="#a371f7" stroke-width="4"/>
      <text y="36" text-anchor="middle" fill="#8b949e" font-size="11">roll</text>
    </g>`;
  $("joints").innerHTML = [...joints].map(([id, j]) =>
    `<tr><td>${id}</td><td>${j.name}</td><td class="v">${j.pos}</td><td class="v">${deg(id).toFixed(1)}°</td></tr>`).join("");
  requestAnimationFrame(drawArm);
}
requestAnimationFrame(drawArm);

// ---- running programs in the guest, streamed into the terminal ----------------------------------------------
let vm = null, bridge = null, port = null;
// onLine(line): called for every complete line of output; return false to keep that line out of the terminal.
async function run(cmd, { user, label, onLine } = {}) {
  print(`$ ${label ?? cmd}\n`, "#8b949e");
  const p = await vm.spawn("sh", ["-c", cmd], { pty: false, ...(user ? { user } : {}) });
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
  state("실행 중", "warn");
  try { return await run(cmd, opts); }
  catch (e) { print(`\n${e.stack || e}\n`, "#f85149"); }
  finally {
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
    const files = Object.fromEntries(await Promise.all(GUEST_FILES.map(async (f) =>
      [f, await (await fetch(here(`../guest/${f}`))).text()])));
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
    actions = source === "device" ? ["line"] : ["check", "wave", ...(prebuilt ? ["lerobot"] : []), "line"];
    for (const id of actions) $(id).disabled = false;
    if (source === "device") say("기타 장치: /dev/ttyACM0 를 Python(pyserial)이나 리눅스 명령으로 쓰세요. 예: python3 -c \"import serial; s=serial.Serial('/dev/ttyACM0'); print(s.readline())\"");
    $("cmd").querySelector("button").disabled = false;
    say("준비 완료. 위 버튼이나 아래 입력창으로 리눅스 명령을 실행하세요.");
    window.h3 = { vm, bridge, port };          // for the console and automated tests
  } catch (e) {
    if (!$("progress").hidden) progress.end(false);
    state("오류", "warn"); print(`\n${e.stack || e}\n`, "#f85149");
    $("boot").disabled = false; $("source").disabled = false;
  }
};

// The check moves the servos only on the simulator. On a real arm it pings and reads: nothing moves and torque is
// not touched, so it needs no confirmation.
$("check").onclick = () => runExclusive(`python3 /work/so101_check.py /dev/ttyACM0 ${$("source").value === "serial" ? 0 : 300}`);
$("wave").onclick = () => {
  // a real arm: small moves around the pose it is in now (wave.py), after the user confirms the space is clear
  if ($("source").value === "serial") {
    if (!confirm("실제 로봇팔이 지금 자세에서 6초 동안 각 관절을 최대 약 ±13° 움직인 뒤, 처음 자세로 돌아가 힘을 풉니다. 팔 주변을 비웠나요?")) return;
    return runExclusive("python3 /work/wave.py 6 /dev/ttyACM0 150");
  }
  return runExclusive("python3 /work/wave.py 6 /dev/ttyACM0");
};
// LeRobot's own motor bus (SerialMotorsBus, the class its SO-101 follower uses): read-only, safe on a real arm
$("lerobot").onclick = () => runExclusive("python3 /work/lerobot_bus.py /dev/ttyACM0 20");
$("cmd").onsubmit = (e) => { e.preventDefault(); const c = $("line").value.trim(); if (c) { $("line").value = ""; runExclusive(c); } };
