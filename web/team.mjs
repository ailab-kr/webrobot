// The team workbench (team.html): a team designs a JOB program on the 3D twin, at its own PC, and submits it to the
// robot station (the teacher's PC with the real arms) as a link or a code. No Linux here: the twin runs the program
// in JavaScript (web/job.mjs), so the page is ready at once on any school PC.
import { createArm3D } from "./arm3d.mjs";
import * as J from "./job.mjs";
import { createEditor, createJog, createSimRunner } from "./jobui.mjs";
import { EXAMPLES, TIPS } from "./job-examples.mjs";

const $ = (id) => document.getElementById(id);
const KEY = "webrobot.team.v1";
let st = { team: "1팀", nick: "", mission: "pick", programs: {}, best: {} };
try { st = { ...st, ...JSON.parse(localStorage.getItem(KEY)) }; } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };
const toast = (t) => { const d = document.createElement("div"); d.className = "toast"; d.textContent = t; document.body.append(d); setTimeout(() => d.remove(), 2200); };

// ---- the twin, the jog, the editor ----------------------------------------------------------------------------------------
const view = createArm3D($("stage"));
let pose = J.HOME.slice(), running = false;
view.setJoints(pose);
const sim = createSimRunner(view, { onStep: (k) => editor.highlight(k), onPose: (q) => { pose = q.slice(); } });
const jog = createJog($("jog"), { get: () => pose.slice(), set: (q) => { if (running) return; pose = q; view.setJoints(q); } });
const editor = createEditor($("editor"), {
  getPose: () => pose,
  onPreview: (q) => { if (running) return; pose = q; view.setJoints(q); jog.refresh(); },
  onChange: (p) => { st.programs[st.mission] = { ...p, team: st.team, title: st.nick, mission: st.mission }; save(); },
});

// ---- team and mission ---------------------------------------------------------------------------------------------------
$("team").innerHTML = Array.from({ length: 8 }, (_, i) => `<option>${i + 1}팀</option>`).join("");
$("team").value = st.team; $("nick").value = st.nick;
$("mission").innerHTML = Object.entries(J.MISSIONS).map(([k, m]) => `<option value="${k}">${m.name}</option>`).join("");
$("team").onchange = () => { st.team = $("team").value; save(); editor.set({ ...editor.get(), team: st.team }); };
$("nick").onchange = () => { st.nick = $("nick").value.trim().slice(0, 16); save(); editor.set({ ...editor.get(), title: st.nick }); };
function setMission(m) {
  st.mission = J.MISSIONS[m] ? m : "pick"; save();
  $("mission").value = st.mission;
  const M = J.MISSIONS[st.mission], tip = TIPS[st.mission];
  $("missionChip").textContent = M.name; $("goalChip").textContent = M.goal;
  $("brief").innerHTML = `<b>${M.name}</b><p>${M.goal}</p>
    <details><summary>힌트 보기</summary><ol>${tip.hints.map((h) => `<li>${h}</li>`).join("")}</ol></details>
    <div class="roles"><span>🧑‍💻 프로그래머</span><span>🦾 티칭 담당</span><span>🛑 안전 담당</span><span>📋 품질 기록</span></div>`;
  editor.set(st.programs[st.mission] ?? J.emptyProgram(st.team, st.mission));
  sim.setMission(st.mission);
  showBest(); $("result").hidden = true;
}
$("mission").onchange = () => setMission($("mission").value);
function showBest() {
  const b = st.best[st.mission];
  $("best").innerHTML = b ? `우리 팀 최고 기록 <b>${b.toFixed(1)}초</b> (시뮬)` : "시뮬 실행으로 기록을 재 보세요";
}

// ---- run on the twin ----------------------------------------------------------------------------------------------------
function busy(yes) {
  running = yes;
  $("runBtn").disabled = yes; $("stopBtn").disabled = !yes;
  $("stateChip").textContent = yes ? "▶ 시뮬 실행 중" : "편집 중";
  $("stateChip").className = yes ? "chip warn" : "chip";
}
$("runBtn").onclick = async () => {
  const r = editor.result;
  if (r.errors.length) { showResult(false, `안전 검사에서 막혔어요: ${r.errors[0].msg}`); return; }
  busy(true); $("result").hidden = true;
  const res = await sim.run(editor.get(), { mission: st.mission, rate: Number($("rate").value) });
  busy(false); jog.refresh();
  if (res.stopped) return;
  if (res.ok) {
    const best = st.best[st.mission];
    if (!best || res.seconds < best - 1e-6) { st.best[st.mission] = res.seconds; save(); }
    showBest();
  }
  showResult(res.ok, `${res.ok === null ? "🧑‍🏫" : res.ok ? "✅" : "❌"} ${res.msg} · 사이클 ${res.seconds.toFixed(1)}초`);
};
$("stopBtn").onclick = () => sim.stop();
$("homeBtn").onclick = () => { if (running) return; pose = J.HOME.slice(); view.setJoints(pose); sim.setMission(st.mission); jog.refresh(); $("result").hidden = true; };
function showResult(ok, text) {
  const el = $("result"); el.hidden = false; el.textContent = text;
  el.className = `result ${ok ? "ok" : ok === false ? "bad" : ""}`;
}

// ---- examples, new, python, import --------------------------------------------------------------------------------------
$("exampleBtn").onclick = () => {
  const ex = EXAMPLES[st.mission];
  if (!ex) return toast("이 미션은 예제가 없어요: 팀이 직접 설계해요");
  if (editor.get().steps.length && !confirm("지금 프로그램을 예제로 바꿀까요? (지금 것은 사라져요)")) return;
  editor.set({ ...ex(), team: st.team, title: st.nick, mission: st.mission });
  toast("예제를 불러왔어요. ▶ 시뮬 실행으로 확인하고, 고쳐 보세요");
};
$("newBtn").onclick = () => {
  if (editor.get().steps.length && !confirm("포인트와 프로그램을 모두 지울까요?")) return;
  editor.set(J.emptyProgram(st.team, st.mission));
};
const dlg = (id) => { $(id).showModal(); };
$("pyBtn").onclick = () => { $("pyCode").textContent = J.toPython({ ...editor.get(), team: st.team, title: st.nick }); dlg("pyDlg"); };
$("pyClose").onclick = () => $("pyDlg").close();
$("importBtn").onclick = async () => {
  const text = prompt("다른 PC나 스테이션에서 받은 코드(WR1.…) 또는 링크를 붙여 넣으세요");
  if (!text) return;
  try {
    const p = await J.decode(text);
    if (p.mission !== st.mission) setMission(p.mission);
    editor.set({ ...p, team: st.team, title: st.nick });
    toast(`${p.team}${p.title ? " " + p.title : ""}의 프로그램을 불러왔어요`);
  } catch (e) { alert(e.message); }
};

// ---- submit ------------------------------------------------------------------------------------------------------------
$("submitBtn").onclick = async () => {
  const p = { ...editor.get(), team: st.team, title: st.nick, mission: st.mission };
  const r = J.check(p);
  $("submitCheck").innerHTML = r.errors.length
    ? `<div class="ck bad"><b>⛔ 안전 검사를 통과하지 못했어요.</b> 스테이션에서 실물로 실행할 수 없으니 먼저 고치세요. (제출은 할 수 있어요: 선생님과 함께 고칠 때)</div>`
    : `<div class="ck ok"><b>✅ 안전 검사 통과</b> · 한 번 ${r.total.toFixed(1)}초, 실물 약 ${r.realTotal.toFixed(0)}초${st.best[st.mission] ? ` · 시뮬 성공 기록 ${st.best[st.mission].toFixed(1)}초` : " · 아직 시뮬에서 성공한 적이 없어요"}</div>`;
  const code = await J.encode(p);
  $("subCode").textContent = code;
  $("subLink").textContent = new URL(`station.html#job=${code}`, location.href).href;
  dlg("submitDlg");
};
$("subClose").onclick = () => $("submitDlg").close();
document.addEventListener("click", async (e) => {
  const id = e.target.dataset?.copy; if (!id) return;
  try { await navigator.clipboard.writeText($(id).textContent); toast("복사했어요"); }
  catch { const r = document.createRange(); r.selectNodeContents($(id)); getSelection().removeAllRanges(); getSelection().addRange(r); toast("선택했어요: Ctrl+C로 복사하세요"); }
});

const q = new URLSearchParams(location.search);
setMission(q.get("mission") ?? st.mission);
window.webrobotTeam = { view, editor, sim, J, get pose() { return pose; } };      // for the tests
