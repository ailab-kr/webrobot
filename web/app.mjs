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
async function run(cmd, { user, label } = {}) {
  print(`$ ${label ?? cmd}\n`, "#8b949e");
  const p = await vm.spawn("sh", ["-c", cmd], { pty: false, ...(user ? { user } : {}) });
  const pump = async (s, color) => { const r = s.getReader(); for (;;) { const { value, done } = await r.read(); if (done) break; print(dec.decode(value, { stream: true }), color); } };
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
  try {
    const source = $("source").value;
    state("로봇 연결 중", "warn");
    port = await openRobot(source);           // Web Serial asks for the device here, on the click
    say(`장치: ${{ serial: "SO-101 (Web Serial)", device: `USB 시리얼 장치 ${$("baud").value} bps`, sim: "시뮬레이터 SO-101" }[source]} (USB ${JSON.stringify(port.getInfo?.() ?? {})})`);

    state("Linux 부팅 중", "warn");
    const files = Object.fromEntries(await Promise.all(GUEST_FILES.map(async (f) =>
      [f, await (await fetch(here(`../guest/${f}`))).text()])));
    const prebuilt = !params.has("debian") && (await fetch(IMAGE, { method: "HEAD" }).then((r) => r.ok, () => false));
    const useNet = !prebuilt || params.has("net");   // ?net: the guest gets the network (pip, apt) via a Wisp proxy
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

    state("패키지 확인 중", "warn");
    if (!prebuilt) say("기본 Debian: python3, pyserial, socat, feetech-servo-sdk를 설치합니다 (첫 실행만 몇 분)");
    await run(GUEST_SETUP, { user: "root", label: prebuilt ? "check: python3, pyserial, socat, Feetech SDK" : "sudo sh guest-setup (apt: python3 python3-serial socat; pip: feetech-servo-sdk)" });

    state("브리지 연결 중", "warn");
    bridge = await startSerialBridge(vm, port, { log: (m) => say(m), onTraffic: tap });
    setInterval(() => {
      const s = bridge.stats, sim = port.stats;
      $("stats").textContent = `bridge  to device ${s.toDevice} B   to guest ${s.toGuest} B   connections ${s.connections}` +
        (sim ? `\nsimulator packets ${sim.packets}` : "");
    }, 500);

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
