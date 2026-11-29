// The physics lab (lab.html): the WebRobot engine (runtime.mjs) with a PhysicsSerialPort, so the guest's
// /dev/ttyACM0 leads to an SO-101 simulated by Genesis World (sim/genesis/server.py). The view draws the robot from
// its URDF meshes at the poses physics computes; the table compares what the program commanded with what the joints
// did. The lessons and the student's files run unchanged.
import { createRuntime, applyViewLine, toDeg } from "./runtime.mjs";
import { PhysicsSerialPort } from "./physics-port.mjs";
import { LESSONS } from "./lessons.mjs";
import { Workspace } from "./workspace.mjs";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const NAMES = ["shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll", "gripper"];

// terminal
const term = $("term");
function print(text, color) {
  const atEnd = term.scrollTop + term.clientHeight >= term.scrollHeight - 4;
  const s = document.createElement("span"); if (color) s.style.color = color;
  s.textContent = text.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, ""); term.append(s);
  if (atEnd) term.scrollTop = term.scrollHeight;
}
const say = (m) => print(`\n▶ ${m}\n`, "#a371f7");
function state(text, kind = "") { $("state").textContent = text; $("state").className = `badge ${kind}`; }

const rt = createRuntime({
  print, say, state,
  busy(on) { $("run").disabled = on; $("stop").disabled = !on; $("file").disabled = on; },
});

// the server address: ?server=..., else the last one used, else this computer
const saved = localStorage.getItem("webrobot.lab.server");
$("url").value = params.get("server") || saved || "ws://localhost:8765";
$("howto").textContent = [
  "# 서버 한 번 설치 (Linux, Python 3.12+; 자세한 것: sim/genesis/README.md)",
  "sh sim/genesis/setup.sh            # venv + genesis-world + SO-101 모델",
  "# 실행 (GPU: --backend cuda(NVIDIA) · amdgpu(AMD ROCm) · metal(Apple))",
  "sh sim/genesis/run.sh              # ws://localhost:8765",
].join("\n");

// the view
let view = null;
const viewReady = import("./lab3d.mjs").then(({ createLab3D }) => { view = createLab3D($("view")); window.webrobotLab = { get view() { return view; }, rt }; });
const banner = (text) => {
  const el = $("banner"), [t = "", b = "", s = ""] = text.split("|");
  el.hidden = !text; el.innerHTML = `<div class="t"></div><div class="b"></div><div class="s"></div>`;
  el.querySelector(".t").textContent = t; el.querySelector(".b").textContent = b; el.querySelector(".s").textContent = s;
};
$("clearTrail").onclick = () => view?.clearTrail();
$("cam").onclick = () => view?.resetCamera();
$("reset").onclick = () => { rt.port?.reset?.(); view?.clearTrail(); };

// commanded vs physics, per joint
// with torque off a slider moves the joint the way a hand would (lesson 7's demonstration); gravity still pulls
const RANGE = [[-110, 110], [-86, 114], [-113, 80], [-90, 100], [-150, 150], [-10, 100]];
$("joints").innerHTML = NAMES.map((n, i) => `<tr><td>${n}</td><td id="jg${i}">—</td><td id="jp${i}">—</td><td id="jd${i}">—</td>` +
  `<td class="hand"><input type="range" id="jh${i}" min="${RANGE[i][0]}" max="${RANGE[i][1]}" value="0" disabled aria-label="${n} 손으로 움직이기"></td></tr>`).join("");
const hands = NAMES.map((_, i) => $(`jh${i}`));
hands.forEach((s, i) => (s.oninput = () => rt.moveByHand(i + 1, Math.round(2048 + (+s.value * 4096) / 360))));
setInterval(() => {
  if (!rt.port?.servos) return;
  const pos = rt.jointSteps();
  [...rt.port.servos.values()].forEach((s, i) => {
    const on = !!s.mem[40], goal = toDeg(s.get("Goal_Position")), now = toDeg(pos[i]), d = now - goal;
    $(`jg${i}`).textContent = on ? `${goal.toFixed(1)}°` : "힘 꺼짐";
    $(`jp${i}`).textContent = `${now.toFixed(1)}°`;
    $(`jd${i}`).textContent = on ? `${d >= 0 ? "+" : ""}${d.toFixed(1)}°` : "";
    $(`jd${i}`).className = on && Math.abs(d) > 3 ? "big" : "";
    const h = hands[i], free = rt.handFree(i + 1);
    h.disabled = !free;
    if (document.activeElement !== h || !free) h.value = Math.round(now);
  });
  if (view) { const t = view.tip; $("tipInfo").textContent = `손끝 x ${t.x.toFixed(1)}  y ${t.y.toFixed(1)}  z ${t.z.toFixed(1)} cm`; }
}, 100);

// connect to the server, then boot Linux with the physics port as the robot
async function start() {
  if (rt.booting) return rt.booting;          // first: rt.vm is set halfway through a boot
  if (rt.vm) return true;
  const url = $("url").value.trim();
  $("go").disabled = true; $("url").disabled = true;
  await viewReady;
  const port = new PhysicsSerialPort(url, {
    onState: (m) => { view?.update(m); $("phys").textContent = `물리 ${port.hello.backend} · ×${m.rtf} 실시간 · ${m.t.toFixed(0)}초`; $("phys").className = `badge ${m.rtf >= 1 ? "ok" : "warn"}`; },
    onClose: () => { $("phys").textContent = "물리 서버 연결 끊김"; $("phys").className = "badge bad"; },
  });
  try {
    state("물리 서버 연결 중", "warn");
    const hello = await port.connect();
    localStorage.setItem("webrobot.lab.server", url);
    // the meshes come from the same server and port, over http(s)
    await view.setRobot(hello, new URL(hello.meshes, url.replace(/^ws/, "http")).href);
    $("connect").hidden = true;
    say(`물리 서버: ${url} · Genesis 백엔드 ${hello.backend} · dt ${hello.dt}s`);
  } catch (e) {
    state("연결 실패", "bad"); print(`\n${e.message}\n`, "#f85149");
    $("go").disabled = false; $("url").disabled = false;
    return false;
  }
  const ok = await rt.boot("physics", { port });
  if (ok) { $("go").textContent = "✓ 연결됨"; say("준비 완료. 파일을 고르고 ▶ 실행하세요. 레슨 코드가 물리 시뮬레이션 위에서 그대로 돕니다."); }
  else { $("go").disabled = false; $("url").disabled = false; }
  return ok;
}
$("go").onclick = start;

// files: the lessons and the student's own files (the same workspace as the app)
const ws = new Workspace(new URL("../guest/", import.meta.url).href);
await ws.load();
const files = [...LESSONS.map((l, k) => [`lessons/${l.file}`, `${k + 1}. ${l.title}`]), ...ws.myFiles().map((p) => [p, `내 파일: ${p.split("/")[1]}`])];
$("file").innerHTML = files.map(([p, label]) => `<option value="${p}">${label}</option>`).join("");
$("file").value = params.get("file") || localStorage.getItem("webrobot.lab.file") || "lessons/06_pick_and_place.py";
let editor = null;
try {
  const { createEditor } = await import("./editor.mjs");
  editor = createEditor($("editor"), { onChange: (p, text) => ws.exists(p) && ws.write(p, text), onRun: run, onStop: () => rt.stop() });
  window.webrobotEditor = editor;
} catch (e) { print(`편집기를 불러오지 못했습니다: ${e}\n`, "#f85149"); }
const openSelected = () => { const p = $("file").value; localStorage.setItem("webrobot.lab.file", p); editor?.open(p, ws.read(p)); };
$("file").onchange = openSelected;
openSelected();

async function run() {
  if (rt.busy) return;
  if (!(await start())) return;
  const p = $("file").value;
  editor?.clearError(); view?.clearTrail(); view?.setTargets([]); banner("");
  const r = await rt.runFile(ws, p, { onView: (line) => applyViewLine(line, { ...view, resetScene: () => rt.port.reset(), clearCloud() {}, setCloud() {} }, banner) });
  print(`\n${r.ok ? "✓ 끝" : r.stopped ? "■ 정지함" : `✕ 오류 (종료 코드 ${r.code ?? "?"})`} · ${rt.lastRunSeconds.toFixed(1)}초\n`, r.ok ? "#3fb950" : "#f85149");
  if (r.errAt?.path === p) editor?.gotoError(r.errAt.line);
}
$("run").onclick = run;
$("stop").onclick = () => rt.stop();
document.addEventListener("keydown", (e) => {
  if (e.defaultPrevented) return;
  if (e.key === "F5" && !e.shiftKey) { e.preventDefault(); run(); } else if (e.key === "F5" && e.shiftKey) { e.preventDefault(); rt.stop(); }
});
state("대기");
