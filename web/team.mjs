// The team workbench (team.html): a team designs a JOB program on the 3D twin, at its own PC, and submits it to the
// robot station (the teacher's PC with the real arms) as a link or a code. No Linux here: the twin runs the program
// in JavaScript (web/job.mjs), so the page is ready at once on any school PC.
import { createArm3D } from "./arm3d.mjs";
import * as J from "./job.mjs";
import { createEditor, createJog, createSimRunner, createViewBar } from "./jobui.mjs";
import { EXAMPLES, TIPS } from "./job-examples.mjs";

const $ = (id) => document.getElementById(id);
const KEY = "webrobot.team.v1";
let st = { team: "1팀", nick: "", mission: "pick", programs: {}, best: {}, done: {}, guided: false };
try { st = { ...st, ...JSON.parse(localStorage.getItem(KEY)) }; } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };
const toast = (t, ms = 2400) => { const d = document.createElement("div"); d.className = "toast"; d.textContent = t; document.body.append(d); setTimeout(() => d.remove(), ms); };

// ---- the twin, the jog, the editor ----------------------------------------------------------------------------------------
const view = createArm3D($("stage"));
let pose = J.HOME.slice(), running = false, cursor = 0;      // cursor: the next line "⏭ 한 줄씩" plays
view.setJoints(pose);
const sim = createSimRunner(view, { onStep: (k) => editor.highlight(k), onPose: (q) => { pose = q.slice(); } });
const jog = createJog($("jog"), { get: () => pose.slice(), set: (q) => { if (running) return; pose = q; view.setJoints(q); hideHint(); } });
const editor = createEditor($("editor"), {
  getPose: () => pose,
  onPreview: (q) => { if (running) return; pose = q; view.setJoints(q); jog.refresh(); },
  onChange: (p) => { st.programs[st.mission] = { ...p, team: st.team, title: st.nick, mission: st.mission }; save(); cursor = 0; stepLabel(); },
});
// 🎯 click to move: the tip goes above the clicked spot of the table, at its height now (at least 4 cm up)
createViewBar($("stage").parentElement, view, {
  onPick(nx, ny) {
    if (running) return;
    const p = view.pointOnFloor(nx, ny, 0); if (!p) return;
    const z = Math.max(4, J.fk(pose).z);
    if (jog.moveTip(p.x, p.y, z)) toast(`손끝을 x ${p.x.toFixed(1)} · y ${p.y.toFixed(1)} 위(높이 ${z.toFixed(0)} cm)로. 이제 좌표 조그의 Z− 로 내려 보세요`, 3200);
    else toast("거기는 팔이 닿지 않아요. 로봇에 더 가까운 곳을 눌러 보세요");
  },
});

// ---- team and mission ---------------------------------------------------------------------------------------------------
$("team").innerHTML = Array.from({ length: 8 }, (_, i) => `<option>${i + 1}팀</option>`).join("");
$("team").value = st.team; $("nick").value = st.nick;
function missionOptions() {
  $("mission").innerHTML = Object.entries(J.MISSIONS).map(([k, m]) => `<option value="${k}">${st.done[k] ? "✅ " : ""}${m.name}</option>`).join("");
  $("mission").value = st.mission;
  const n = Object.keys(J.MISSIONS).filter((k) => st.done[k]).length;
  $("progress").textContent = `미션 ${n}/${Object.keys(J.MISSIONS).length}`;
  $("progress").className = `chip${n ? " ok" : ""}`;
}
$("team").onchange = () => { st.team = $("team").value; save(); editor.set({ ...editor.get(), team: st.team }); };
$("nick").onchange = () => { st.nick = $("nick").value.trim().slice(0, 16); save(); editor.set({ ...editor.get(), title: st.nick }); };
function setMission(m) {
  st.mission = J.MISSIONS[m] ? m : "pick"; save();
  missionOptions();
  const M = J.MISSIONS[st.mission], tip = TIPS[st.mission];
  $("missionChip").textContent = M.name; $("goalChip").textContent = M.goal;
  $("brief").innerHTML = `<b>${M.name}</b>${st.done[st.mission] ? ` <span class="chip ok" style="margin-left:6px">✅ 성공한 미션</span>` : ""}<p>${M.goal}</p>
    <details><summary>힌트 보기</summary><ol>${tip.hints.map((h) => `<li>${h}</li>`).join("")}</ol></details>
    <div class="roles"><span>🧑‍💻 프로그래머</span><span>🦾 티칭 담당</span><span>🛑 안전 담당</span><span>📋 품질 기록</span></div>`;
  editor.set(st.programs[st.mission] ?? J.emptyProgram(st.team, st.mission), { fresh: true });
  sim.setMission(st.mission);
  showBest(); $("result").hidden = true; hideHint();
}
$("mission").onchange = () => setMission($("mission").value);
function showBest() {
  const b = st.best[st.mission];
  $("best").innerHTML = b ? `우리 팀 최고 기록 <b>${b.toFixed(1)}초</b> (시뮬)` : "시뮬 실행으로 기록을 재 보세요";
}

// ---- run on the twin: all of it, or one line at a time ----------------------------------------------------------------------
function busy(yes, what = "▶ 시뮬 실행 중") {
  running = yes;
  $("runBtn").disabled = $("stepBtn").disabled = yes; $("stopBtn").disabled = !yes;
  $("stateChip").textContent = yes ? what : "편집 중";
  $("stateChip").className = yes ? "chip warn" : "chip";
}
function hideHint() { $("hint").hidden = true; }
function showHint(text) { if (!text) return hideHint(); $("hint").hidden = false; $("hint").innerHTML = `<b>💡 왜 안 됐을까?</b> ${text}`; }
async function runAll() {
  if (running) return;
  const r = editor.result;
  if (r.errors.length) { showResult(false, `안전 검사에서 막혔어요: ${r.errors[0].msg}`); return; }
  busy(true); $("result").hidden = true; hideHint(); cursor = 0; stepLabel();
  const res = await sim.run(editor.get(), { mission: st.mission, rate: Number($("rate").value) });
  busy(false); jog.refresh();
  if (res.stopped) return;
  if (res.ok) {
    const best = st.best[st.mission], first = !st.done[st.mission];
    if (!best || res.seconds < best - 1e-6) st.best[st.mission] = res.seconds;
    st.done[st.mission] = true; save(); showBest(); missionOptions();
    if (first) { toast("🎉 미션 성공! 이제 📤 스테이션에 제출해서 진짜 로봇으로 확인해요", 4000); $("submitBtn").classList.add("pulse"); }
  }
  showResult(res.ok, `${res.ok === null ? "🧑‍🏫" : res.ok ? "✅" : "❌"} ${res.msg} · 사이클 ${res.seconds.toFixed(1)}초`);
  showHint(res.hint);
}
function stepLabel() { $("stepBtn").textContent = cursor ? `⏭ ${cursor + 1}번 줄` : "⏭ 한 줄씩"; }
async function runStep() {
  if (running) return;
  const p = editor.get(), r = editor.result;
  if (r.errors.length) { showResult(false, `안전 검사에서 막혔어요: ${r.errors[0].msg}`); return; }
  if (cursor >= p.steps.length) cursor = 0;
  busy(true, `⏭ ${cursor + 1}번 줄`); $("result").hidden = true; hideHint();
  const res = await sim.run(p, { mission: st.mission, rate: 1, only: cursor });
  busy(false); jog.refresh();
  if (res.stopped) return;
  cursor += 1;
  showResult(undefined, `${res.msg}${cursor >= p.steps.length ? " · 마지막 줄이에요" : ` · 다음: ${cursor + 1}번 줄`}`);
  if (cursor >= p.steps.length) cursor = 0;
  stepLabel(); editor.highlight(cursor ? cursor - 1 : p.steps.length - 1);
}
$("runBtn").onclick = runAll;
$("stepBtn").onclick = runStep;
$("stopBtn").onclick = () => sim.stop();
$("homeBtn").onclick = () => { if (running) return; pose = J.HOME.slice(); view.setJoints(pose); sim.setMission(st.mission); jog.refresh(); $("result").hidden = true; hideHint(); cursor = 0; stepLabel(); editor.highlight(-1); };
function showResult(ok, text) {
  const el = $("result"); el.hidden = false; el.textContent = text;
  el.className = `result ${ok ? "ok" : ok === false ? "bad" : ""}`;
}

// keys: Ctrl+Enter run, Ctrl+. one line, Esc stop, Ctrl+Z / Ctrl+Y undo / redo (not while typing in a box)
document.addEventListener("keydown", (e) => {
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName ?? "") || document.querySelector("dialog[open]");
  if (e.key === "Escape" && running) { e.preventDefault(); sim.stop(); return; }
  if (typing) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key === "Enter") { e.preventDefault(); runAll(); }
  else if (mod && e.key === ".") { e.preventDefault(); runStep(); }
  else if (mod && (e.key === "z" || e.key === "Z") && !e.shiftKey) { e.preventDefault(); editor.undo(); }
  else if (mod && (e.key === "y" || ((e.key === "z" || e.key === "Z") && e.shiftKey))) { e.preventDefault(); editor.redo(); }
});

// ---- examples, new, python, import --------------------------------------------------------------------------------------
$("exampleBtn").onclick = () => {
  const ex = EXAMPLES[st.mission];
  if (!ex) return toast("이 미션은 예제가 없어요: 팀이 직접 설계해요");
  editor.set({ ...ex(), team: st.team, title: st.nick, mission: st.mission });
  toast("예제를 불러왔어요. 되돌리려면 ↶ (Ctrl+Z)");
};
$("newBtn").onclick = () => {
  editor.set(J.emptyProgram(st.team, st.mission));
  toast("새로 시작해요. 되돌리려면 ↶ (Ctrl+Z)");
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

// ---- the guide: on the first visit, and from "❓ 사용법" ------------------------------------------------------------------------
$("helpBtn").onclick = () => dlg("guideDlg");
$("guideClose").onclick = () => { $("guideDlg").close(); st.guided = true; save(); };
$("guideExample").onclick = () => { $("guideDlg").close(); st.guided = true; save(); $("exampleBtn").click(); };

// ---- submit ------------------------------------------------------------------------------------------------------------
$("submitBtn").onclick = async () => {
  $("submitBtn").classList.remove("pulse");
  const p = { ...editor.get(), team: st.team, title: st.nick, mission: st.mission };
  const r = J.check(p);
  $("submitCheck").innerHTML = r.errors.length
    ? `<div class="ck bad"><b>⛔ 안전 검사를 통과하지 못했어요.</b> 스테이션에서 실물로 실행할 수 없으니 먼저 고치세요. (제출은 할 수 있어요: 선생님과 함께 고칠 때)</div>`
    : `<div class="ck ok"><b>✅ 안전 검사 통과</b> · 한 번 ${r.total.toFixed(1)}초, 실물 약 ${r.realTotal.toFixed(0)}초${st.done[st.mission] ? ` · 시뮬 성공 기록 ${st.best[st.mission].toFixed(1)}초` : " · 아직 시뮬에서 성공한 적이 없어요"}</div>`;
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
if (!st.guided && !q.has("noguide")) dlg("guideDlg");
window.webrobotTeam = { view, editor, sim, jog, J, get pose() { return pose; } };      // for the tests
