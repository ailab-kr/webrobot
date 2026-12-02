// The robot station (station.html): the teacher's PC with the real arms (a leader and a follower) and the projector.
// Teams submit JOB programs from their workbenches (team.html) as links or codes; here each team's program goes
// through the same five steps every time, the way a program reaches a robot on a factory floor:
//   1 the safety check (web/job.mjs check)   2 a 3D preview   3 the people's check (three boxes, ticked by the
//   team's safety officer)   4 the real run (Python in the tab's Linux: guest/lessons/jobkit.py, at the speed
//   override)   5 the teacher's verdict, which goes on the board with the cycle time.
// The leader arm is the teach pendant: a student moves it, the follower copies it, "📍" saves the pose as a point.
import { createArm3D } from "./arm3d.mjs";
import { createRuntime } from "./runtime.mjs";
import * as J from "./job.mjs";
import { createEditor, createJog, createSimRunner, createViewBar, esc } from "./jobui.mjs";

const $ = (id) => document.getElementById(id);
const KEY = "webrobot.station.v1";
const newTeam = (id) => ({ id, title: "", program: null, ver: 0, at: 0, by: "", results: [] });
let S = { mission: "pick", speed: 25, cur: "1팀", teams: Array.from({ length: 6 }, (_, i) => newTeam(`${i + 1}팀`)) };
try { const s = JSON.parse(localStorage.getItem(KEY)); if (s?.teams) S = { ...S, ...s }; } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };
const toast = (t) => { const d = document.createElement("div"); d.className = "toast"; d.textContent = t; document.body.append(d); setTimeout(() => d.remove(), 2600); };
const team = (id = S.cur) => S.teams.find((t) => t.id === id);
const fmt = (s) => (s == null ? "–" : `${s.toFixed(1)}초`);

// ---- the 3D view, the editor, the jog ---------------------------------------------------------------------------------------
let loading = true;                            // the editor is being filled (not an edit): until the page is set up
let busy = false, teaching = false;
const flow = { preview: null, ran: null };     // preview: null | {ok, msg}; ran: null | {seconds, ok3d, real}
const view = createArm3D($("stage"));
let pose = J.HOME.slice(), livePose = null;
view.setJoints(pose);
const sim = createSimRunner(view, { onStep: (k) => editor.highlight(k), onPose: (q) => { pose = q.slice(); } });
const jog = createJog($("jog"), { get: () => pose.slice(), set: (q) => { if (busy) return; pose = q; view.setJoints(q); } });
const editor = createEditor($("editor"), {
  getPose: () => (teaching && livePose ? livePose : pose),
  onPreview: (q) => { if (busy) return; pose = q; view.setJoints(q); jog.refresh(); },
  onChange: (p) => {
    const t = team(); if (!t || loading) return;
    t.program = { ...p, team: t.id, title: t.title, mission: p.mission || S.mission };
    t.by = "스테이션에서 수정"; t.at = Date.now();
    flow.preview = null; save(); renderBoard(); renderFlow();
  },
});
createViewBar($("stage").parentElement, view, {
  onPick(nx, ny) {
    if (busy) return;
    const p = view.pointOnFloor(nx, ny, 0); if (!p) return;
    if (!jog.moveTip(p.x, p.y, Math.max(4, J.fk(pose).z))) toast("거기는 팔이 닿지 않아요");
  },
});

// ---- the board ------------------------------------------------------------------------------------------------------------
// the best successful run on an arm: the real one, or the simulated arm in Linux (a class without a robot)
function bestReal(t) {
  const ok = t.results.filter((r) => (r.mode === "real" || r.mode === "simarm") && r.ok && r.seconds != null && r.mission === S.mission);
  return ok.length ? ok.reduce((a, b) => (b.seconds < a.seconds ? b : a)) : null;
}
function statusOf(t) {
  if (!t.program) return `<span class="badge">미제출</span>`;
  const chk = J.check(t.program), last = t.results.at(-1);
  const b = [`<span class="badge y">v${t.ver}</span>`];
  if (chk.errors.length) b.push(`<span class="badge bad">검사 ⛔ ${chk.errors.length}</span>`);
  if (last) b.push(`<span class="badge ${last.ok ? "ok" : last.ok === false ? "bad" : ""}">${last.mode === "real" ? "실물" : "3D"} ${last.ok ? "성공" : last.ok === false ? "실패" : "실행"}</span>`);
  if (t.program.mission !== S.mission) b.push(`<span class="badge">${J.MISSIONS[t.program.mission]?.short ?? t.program.mission}</span>`);
  return b.join("") + `<span>${t.by ? esc(t.by) : ""}</span>`;
}
function renderBoard() {
  $("board").innerHTML = S.teams.map((t) => {
    const best = bestReal(t);
    return `<div class="tcard${t.id === S.cur ? " cur" : ""}" data-id="${esc(t.id)}">
      <span class="nm">${esc(t.id)}<small>${esc(t.title || "")}</small></span><span class="best">${best ? fmt(best.seconds) : ""}</span>
      <span class="tst">${statusOf(t)}</span></div>`;
  }).join("");
  renderRank();
}
$("board").onclick = (e) => { const c = e.target.closest(".tcard"); if (c && !busy) select(c.dataset.id); };
$("addTeam").onclick = () => { const id = `${S.teams.length + 1}팀`; if (!team(id)) { S.teams.push(newTeam(id)); save(); renderBoard(); } };
$("nextTeam").onclick = () => { if (busy) return; const i = S.teams.findIndex((t) => t.id === S.cur); select(S.teams[(i + 1) % S.teams.length].id); };
function select(id) {
  S.cur = id; save();
  const t = team();
  loading = true; editor.set(t.program ?? J.emptyProgram(t.id, S.mission), { fresh: true }); loading = false;
  rotation.reset();
  flow.preview = null; flow.ran = null;
  document.querySelectorAll(".ok3").forEach((c) => (c.checked = false));
  $("who").innerHTML = `${esc(t.id)}<small>${esc(t.title || (t.program ? "" : "아직 제출 전"))}</small>`;
  $("result").hidden = true; $("timer").firstChild.textContent = "0.0";
  pose = J.HOME.slice(); view.setJoints(pose); sim.setMission(S.mission); jog.refresh();
  renderBoard(); renderFlow(); renderShow();
}

// ---- receiving programs: links, codes, other tabs ---------------------------------------------------------------------------
async function receive(text, quiet = false) {
  const codes = String(text).match(/WR1\.[A-Za-z0-9_-]+/g) ?? [];
  if (!codes.length) { if (!quiet) alert("제출 코드를 찾지 못했어요. 'WR1.'로 시작하는 코드나 링크를 붙여 넣으세요."); return []; }
  const got = [];
  for (const code of codes) {
    try {
      const p = await J.decode(code);
      let t = team(p.team);
      if (!t) { t = newTeam(p.team); S.teams.push(t); }
      t.program = p; t.title = p.title || t.title; t.ver += 1; t.at = Date.now(); t.by = "팀 PC에서 제출";
      got.push(`${t.id} v${t.ver}`);
      if (t.id === S.cur) { loading = true; editor.set(p, { fresh: true }); loading = false; flow.preview = null; }
    } catch (e) { if (!quiet) alert(e.message); }
  }
  save(); renderBoard(); renderFlow();
  if (got.length) toast(`받았어요: ${got.join(", ")}`);
  return got;
}
$("inboxBtn").onclick = async () => { if ((await receive($("inbox").value)).length) $("inbox").value = ""; };
// a link opened in a new tab: hand it to the station already open (the one with the robot), if there is one
const bc = "BroadcastChannel" in window ? new BroadcastChannel("webrobot-station") : null;
if (bc) bc.onmessage = async (e) => {
  if (e.data?.type === "ping") bc.postMessage({ type: "pong" });
  if (e.data?.type === "job") { const got = await receive(e.data.code, true); bc.postMessage({ type: "got", got }); }
};
async function fromHash() {
  const code = location.hash.match(/job=(WR1\.[A-Za-z0-9_-]+)/)?.[1];
  if (!code) return;
  history.replaceState(null, "", location.pathname + location.search);
  const other = bc && await new Promise((res) => {
    const h = (e) => { if (e.data?.type === "pong") { bc.removeEventListener("message", h); res(true); } };
    bc.addEventListener("message", h); bc.postMessage({ type: "ping" }); setTimeout(() => res(false), 500);
  });
  if (other) {
    const got = await new Promise((res) => {
      const h = (e) => { if (e.data?.type === "got") { bc.removeEventListener("message", h); res(e.data.got); } };
      bc.addEventListener("message", h); bc.postMessage({ type: "job", code }); setTimeout(() => res(null), 1500);
    });
    if (got) { $("gate").hidden = false; $("gateMsg").textContent = `이미 열려 있는 스테이션 창의 팀 보드에 들어갔어요: ${got.join(", ")}`; return; }
  }
  await receive(code);
}
window.addEventListener("hashchange", fromHash);

// ---- the five steps -------------------------------------------------------------------------------------------------------
const isReal = () => rt.source === "serial" || rt.source === "serial2";
const allChecked = () => [...document.querySelectorAll(".ok3")].every((c) => c.checked);
function renderFlow() {
  const t = team(), p = t?.program, chk = p ? J.check(p) : null;
  const set = (id, state) => { $(id).classList.toggle("done", state === "done"); $(id).classList.toggle("block", state === "block"); };
  if (!p) { $("f1msg").textContent = "아직 제출 전이에요. 팀 PC에서 제출하거나 오른쪽에서 바로 만들어요."; set("f1", ""); }
  else if (chk.errors.length) { $("f1msg").textContent = `⛔ ${chk.errors[0].msg}`; set("f1", "block"); }
  else { $("f1msg").textContent = `통과 · 한 번 ${chk.total.toFixed(1)}초 · 실물 약 ${(chk.realTotal * 100 / S.speed).toFixed(0)}초 (속도 ${S.speed}%)` + (chk.warnings.length ? ` · ⚠️ ${chk.warnings.length}` : ""); set("f1", "done"); }
  const okCheck = p && !chk.errors.length;
  $("previewBtn").disabled = !okCheck || busy;
  $("f2msg").textContent = flow.preview ? `${flow.preview.ok === false ? "❌" : "✅"} ${flow.preview.msg}` : "실물 전에 화면에서 확인";
  set("f2", flow.preview ? (flow.preview.ok === false ? "block" : "done") : "");
  set("f3", allChecked() ? "done" : "");
  const connected = !!rt.vm && !!rt.source;         // rt.source is set when the boot has finished
  const ready = okCheck && flow.preview && allChecked() && connected && !busy;
  $("realRunBtn").disabled = !ready;
  $("realRunBtn").textContent = isReal() ? "▶ 실물 실행" : "▶ 시뮬레이터 팔로 실행";
  $("f4msg").textContent = !rt.vm ? "위에서 로봇을 연결하세요" : !okCheck ? "안전 검사를 먼저 통과해야 해요" : !flow.preview ? "3D 미리보기를 먼저" : !allChecked() ? "안전 확인 세 가지를 체크" : busy ? "실행 중… 멈춤: ■ 비상 정지(Space)" : `준비 완료 · 속도 ${S.speed}%`;
  set("f4", flow.ran ? "done" : "");
  $("passBtn").disabled = $("failBtn").disabled = !flow.ran || busy;
  $("f5msg").textContent = flow.ran ? `사이클 ${fmt(flow.ran.seconds)}${flow.ran.ok3d != null ? ` · 3D 판정 ${flow.ran.ok3d ? "성공" : "실패"}` : ""}` : "실행 후 선생님이 판정";
}
document.querySelectorAll(".ok3").forEach((c) => (c.onchange = renderFlow));

$("previewBtn").onclick = async () => {
  const t = team(); if (!t?.program || busy) return;
  setBusy(true, "3D 미리보기"); $("result").hidden = true; $("modeChip").textContent = "3D 미리보기";
  const r = await sim.run(t.program, { mission: S.mission });
  setBusy(false);
  if (r.stopped) return;
  flow.preview = r;
  t.results.push({ mode: "preview", ok: r.ok, seconds: r.seconds, mission: S.mission, at: Date.now() });
  save(); showResult(r.ok, `3D 미리보기: ${r.msg} · ${fmt(r.seconds)}`); renderBoard(); renderFlow();
  if (r.hint) toast(`💡 ${r.hint}`, 6000);
};

// ---- the robot: Linux in the tab, the arms over Web Serial ------------------------------------------------------------------------
const out = $("out");
function print(text, color) {
  const s = document.createElement("span"); s.textContent = text; if (color) s.style.color = color;
  out.append(s); while (out.childNodes.length > 600) out.firstChild.remove(); out.scrollTop = out.scrollHeight;
}
const rt = createRuntime({
  print, say: (m) => print(`· ${m}\n`, "#8b949e"),
  state: (text, kind) => { if (!busy) { $("connChip").textContent = text; $("connChip").className = `chip ${kind === "ok" ? "ok" : kind === "bad" ? "bad" : kind === "warn" ? "warn" : ""}`; } },
  progress: { activity: (line) => { $("connChip").textContent = `준비 중: ${String(line).slice(0, 40)}`; } },
});
async function connect(src) {
  if (rt.vm || rt.booting) return;
  $("realBtn").disabled = $("simBtn").disabled = true;
  const ok = await rt.boot(src, {});                 // the port chooser opens here, on the click
  $("realBtn").disabled = $("simBtn").disabled = false;
  if (!ok) { toast("연결하지 못했어요. 로봇 출력(📋 기록 탭)을 확인하세요."); renderFlow(); return; }
  $("realBtn").hidden = $("simBtn").hidden = true;
  $("connChip").textContent = isReal() ? (rt.leader ? "실물: 팔로워 + 리더" : "실물: 팔로워 (리더 없음)") : "시뮬레이터 팔";
  $("connChip").className = "chip ok";
  if (isReal() && !rt.leader) addConnButton("🦾 리더 팔 연결", async (b) => { try { await rt.connectLeader(); b.remove(); $("connChip").textContent = "실물: 팔로워 + 리더"; } catch (e) { toast(e.message); } });
  if (isReal()) addConnButton("⇄ 바꾸기", async () => { try { await rt.swapArms(); toast("리더·팔로워를 바꿨어요"); } catch (e) { toast(e.message); } }, "리더와 팔로워가 반대로 잡혔을 때");
  await checkCalibration();
  renderFlow();
}
function addConnButton(text, fn, title = "") {
  const b = document.createElement("button"); b.className = "btn sm"; b.textContent = text; b.title = title; b.onclick = () => fn(b);
  $("conn").insertBefore(b, $("calChip"));
}
async function checkCalibration() {
  if (!isReal()) { $("calChip").hidden = true; return; }
  let cal = {};
  try { cal = JSON.parse((await rt.shell("cat ~/.webrobot/calibration.json 2>/dev/null")).out || "{}"); } catch {}
  $("calChip").hidden = false;
  $("calChip").textContent = cal.follower ? `보정 ✓${cal.leader ? " (두 팔)" : " (팔로워)"}` : "보정 전: 시작 자세 ±25°만";
  $("calChip").className = `chip ${cal.follower ? "ok" : "warn"}`;
  $("calChip").title = cal.follower ? "" : "앱(app.html)의 '13 로봇 보정'을 한 번 하면 이 브라우저에 저장돼요 (스테이션 탭을 닫고 진행)";
}
$("realBtn").onclick = () => connect("serial2");
$("simBtn").onclick = () => connect("sim");

function setBusy(yes, label = "") {
  busy = yes;
  $("stateChip").textContent = yes ? `▶ ${label}` : "대기";
  $("stateChip").className = `chip ${yes ? "warn" : ""}`;
  renderFlow(); renderShow();
}
function showResult(ok, text) { const el = $("result"); el.hidden = false; el.textContent = text; el.className = `result ${ok ? "ok" : ok === false ? "bad" : ""}`; }

let timerId = null;
function timer(start) {
  clearInterval(timerId);
  if (start == null) return;
  timerId = setInterval(() => { $("timer").firstChild.textContent = ((performance.now() - start) / 1000).toFixed(1); renderShow(); }, 100);
}
function onRobotLine(line, onStep) {
  if (line.startsWith("@@pose ")) {
    const q = line.slice(7).split(",").map(Number);
    if (q.length === 6 && q.every(Number.isFinite)) { livePose = q; view.setJoints(q); if (teaching) $("teachPose").textContent = J.JOINT_KO.map((n, i) => `${n} ${q[i].toFixed(0)}°`).join(" · "); }
    return false;
  }
  const m = line.match(/^@@job step (\d+) (\d+)/);
  if (m) { onStep?.(+m[1], +m[2]); return false; }
  if (line.startsWith("@@")) return false;
  return true;
}

$("realRunBtn").onclick = async () => {
  const t = team(); if (!t?.program || busy || !rt.vm) return;
  const real = isReal();
  setBusy(true, real ? `실물 실행 · 속도 ${S.speed}%` : "시뮬레이터 팔 실행");
  $("modeChip").textContent = real ? "🔴 실물 팔 실시간" : "리눅스 속 시뮬레이터 팔";
  $("result").hidden = true; flow.ran = null;
  view.resetScene(); view.clearTrail(); view.setTargets(J.MISSIONS[S.mission]?.targets ?? []);
  print(`\n── ${t.id} v${t.ver} · ${J.MISSIONS[S.mission].name} · 속도 ${S.speed}% ──\n`, "#facc15");
  let t0 = null, seconds = null, fail = null;
  try {
    await rt.writeGuestFile("~/station/job.py", J.toPython(t.program));
    const end = await rt.runExclusive(`cd ~/station && exec env PYTHONPATH=/work/lessons WEBROBOT_REAL=${real ? 1 : 0} JOB_SPEED=${S.speed} python3 -u job.py`, {
      label: `python3 job.py  (${t.id}, 속도 ${S.speed}%)`,
      onLine: (line) => {
        if (line.trim() === "JOB 끝" && t0 != null) { seconds = (performance.now() - t0) / 1000; timer(null); $("timer").firstChild.textContent = seconds.toFixed(1); }
        return onRobotLine(line, (k) => { if (t0 == null) { t0 = performance.now(); timer(t0); } editor.highlight(k); });
      },
    });
    const code = end?.type === "exit" ? end.code : null;
    if (rt.stopped) fail = "■ 정지: 로봇이 처음 자세로 돌아갔어요";
    else if (code !== 0) fail = "오류로 멈췄어요: 📋 기록 탭의 로봇 출력을 확인하세요";
  } catch (e) { fail = e.message; }
  timer(null); editor.highlight(-1);
  setBusy(false);
  document.querySelectorAll(".ok3").forEach((c) => (c.checked = false));   // the people's check again before the next run
  if (fail) {
    t.results.push({ mode: real ? "real" : "simarm", ok: false, seconds: null, speed: S.speed, mission: S.mission, at: Date.now(), note: fail });
    save(); renderBoard(); renderFlow(); showResult(false, fail); return;
  }
  const cube = view.state.cube, ok3d = S.mission === "pick" || S.mission === "speed" ? !!cube.onTarget && !cube.held : null;
  flow.ran = { seconds, ok3d, real };
  showResult(null, `실행 끝 · 사이클 ${fmt(seconds)} · 선생님, 판정해 주세요`);
  renderFlow(); renderShow();
};
function judge(ok, note = "") {
  const t = team(); if (!flow.ran) return;
  t.results.push({ mode: flow.ran.real ? "real" : "simarm", ok, seconds: flow.ran.seconds, speed: S.speed, mission: S.mission, at: Date.now(), ...(note ? { note } : {}) });
  showResult(ok, `${t.id}: ${ok ? "✅ 성공" : `❌ 실패${note ? ` (${note})` : ""}`} · ${fmt(flow.ran.seconds)}`);
  flow.ran = null; $("reasons").hidden = true; save(); renderBoard(); renderFlow(); renderShow();
}
$("passBtn").onclick = () => judge(true);
// a failure gets its cause: the team's quality recorder writes it down, and it is in the CSV
$("failBtn").onclick = () => { $("reasons").hidden = !$("reasons").hidden; };
$("reasons").onclick = (e) => { const b = e.target.closest("button"); if (b) judge(false, b.textContent.trim()); };

// ---- the rotation timer: each team's turn at the station (6 minutes by default) -------------------------------------------
const rotation = (() => {
  let left = 0, id = null;
  const show = () => {
    const m = Math.floor(left / 60), s = left % 60;
    $("turn").textContent = `⏱ ${m}:${String(s).padStart(2, "0")}`;
    $("turn").className = `chip ${!id ? "" : left <= 0 ? "bad" : left <= 60 ? "warn" : "ok"}`;
    renderShow();
  };
  const api = {
    minutes: () => Math.max(1, Number($("turnMin").value) || 6),
    reset() { clearInterval(id); id = null; left = api.minutes() * 60; $("turnBtn").textContent = "▶ 시작"; show(); },
    toggle() {
      if (id) { clearInterval(id); id = null; $("turnBtn").textContent = "▶ 계속"; show(); return; }
      $("turnBtn").textContent = "⏸ 멈춤";
      id = setInterval(() => { left -= 1; if (left === 0) toast(`⏱ ${team().id}의 시간이 끝났어요. 기록하고 다음 팀으로!`, 5000); show(); }, 1000);
      show();
    },
    get text() { return $("turn").textContent; },
  };
  return api;
})();
$("turnBtn").onclick = () => rotation.toggle();
$("turnMin").onchange = () => rotation.reset();

// emergency stop: the program gets SIGINT, `with JobArm()` takes the arm back to where it started
function estop() { sim.stop(); if (rt.running) rt.stop(); toast("■ 정지했어요"); }
$("estop").onclick = estop;
document.addEventListener("keydown", (e) => {
  if ((e.code === "Space" || e.key === "Escape") && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName ?? "") && (busy || teaching)) { e.preventDefault(); estop(); }
});

// ---- teaching with the leader arm ----------------------------------------------------------------------------------------------
$("teachBtn").onclick = async () => {
  if (!rt.vm || !isReal()) return toast("실물 두 팔을 연결하면 리더 팔로 티칭할 수 있어요. 지금은 ✏️ 프로그램 탭의 3D 조그로 티칭하세요.");
  if (!rt.leader) return toast("리더 팔이 연결되지 않았어요: 위쪽 '🦾 리더 팔 연결'");
  if (busy) return;
  teaching = true; setBusy(true, "티칭 (리더 팔)"); $("modeChip").textContent = "🦾 티칭: 리더 → 팔로워";
  $("teachBtn").disabled = true; $("teachStop").disabled = $("teachSave").disabled = false;
  await rt.runExclusive("cd /tmp && exec env PYTHONPATH=/work/lessons WEBROBOT_REAL=1 python3 -u /work/lessons/jobkit.py teach", { label: "python3 jobkit.py teach", onLine: (l) => onRobotLine(l) });
  teaching = false; setBusy(false);
  $("teachBtn").disabled = false; $("teachStop").disabled = $("teachSave").disabled = true;
};
$("teachStop").onclick = () => rt.stop();
$("teachSave").onclick = () => {
  if (!livePose) return toast("아직 팔로워 자세를 받지 못했어요");
  editor.addPoint(livePose);
  toast(`${team().id}: ${editor.get().points.at(-1).name} 저장`);
};

// ---- records, ranking, presentation --------------------------------------------------------------------------------------------
function ranking() {
  return S.teams.map((t) => ({ t, best: bestReal(t) })).filter((x) => x.best).sort((a, b) => a.best.seconds - b.best.seconds);
}
function renderRank() {
  const r = ranking();
  $("rank").innerHTML = `<tr><th>#</th><th>팀</th><th>최고 기록</th><th>속도</th></tr>` +
    (r.length ? r.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.t.id)} <span class="dim">${esc(x.t.title)}</span></td><td class="t">${fmt(x.best.seconds)}</td><td>${x.best.speed}%${x.best.mode === "simarm" ? " · 시뮬" : ""}</td></tr>`).join("")
      : `<tr><td colspan="4" class="dim">로봇 팔 성공 기록이 아직 없어요</td></tr>`);
  const all = S.teams.flatMap((t) => t.results.map((x) => ({ ...x, id: t.id }))).sort((a, b) => b.at - a.at).slice(0, 30);
  $("history").innerHTML = all.map((x) => `${new Date(x.at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })} · <b>${esc(x.id)}</b> · ${x.mode === "real" ? "실물" : x.mode === "simarm" ? "시뮬 팔" : "3D"} · ${x.ok ? "✅" : x.ok === false ? "❌" : "–"} ${fmt(x.seconds)}${x.speed ? ` · ${x.speed}%` : ""}${x.note ? ` · ${esc(x.note)}` : ""}`).join("<br>") || "아직 없어요";
}
function renderShow() {
  if ($("show").hidden) return;
  const t = team();
  $("showMission").textContent = J.MISSIONS[S.mission].name;
  $("showWho").innerHTML = `${esc(t.id)} <span style="font-size:.5em;color:#cbd5e1">${esc(t.title)}</span>`;
  $("showState").textContent = `${$("stateChip").textContent} · ${$("timer").firstChild.textContent}초 · 남은 시간 ${$("turn").textContent.replace("⏱ ", "")}`;
  $("showRank").innerHTML = ranking().map((x, i) => `<tr><td>${["🥇", "🥈", "🥉"][i] ?? i + 1}</td><td>${esc(x.t.id)} <span style="color:#94a3b8;font-size:.7em">${esc(x.t.title)}</span></td><td class="t">${fmt(x.best.seconds)}</td></tr>`).join("") || `<tr><td style="color:#94a3b8">아직 기록이 없어요</td></tr>`;
}
$("showBtn").onclick = () => { $("show").hidden = false; renderShow(); };
$("showClose").onclick = () => { $("show").hidden = true; };
$("exportBtn").onclick = () => {
  const rows = [["팀", "팀 이름", "미션", "방식", "결과", "사이클(초)", "속도(%)", "시각", "메모"]];
  for (const t of S.teams) for (const r of t.results) rows.push([t.id, t.title, r.mission, r.mode, r.ok == null ? "" : r.ok ? "성공" : "실패", r.seconds?.toFixed(2) ?? "", r.speed ?? "", new Date(r.at).toLocaleString("ko-KR"), r.note ?? ""]);
  const csv = "﻿" + rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = `robot-station-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
};
$("resetBtn").onclick = () => {
  if (!confirm("모든 팀의 프로그램과 기록을 지울까요? (먼저 ⬇ 기록 CSV로 저장해 두세요)")) return;
  S.teams = Array.from({ length: 6 }, (_, i) => newTeam(`${i + 1}팀`)); S.cur = "1팀"; save(); select("1팀");
};

// ---- tabs, mission, speed --------------------------------------------------------------------------------------------------
document.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => {
  document.querySelectorAll("[data-tab]").forEach((x) => x.classList.toggle("on", x === b));
  for (const p of ["prog", "teach", "log"]) $(`pane-${p}`).hidden = p !== b.dataset.tab;
}));
$("mission").innerHTML = Object.entries(J.MISSIONS).map(([k, m]) => `<option value="${k}">${m.name}</option>`).join("");
$("mission").onchange = () => { S.mission = $("mission").value; save(); $("missionChip").textContent = J.MISSIONS[S.mission].name; sim.setMission(S.mission); flow.preview = null; renderBoard(); renderFlow(); };
document.querySelectorAll("#speed button").forEach((b) => (b.onclick = () => {
  S.speed = Number(b.dataset.v); save();
  document.querySelectorAll("#speed button").forEach((x) => x.classList.toggle("on", x === b));
  renderFlow();
}));

$("mission").value = S.mission; $("missionChip").textContent = J.MISSIONS[S.mission].name;
document.querySelector(`#speed button[data-v="${S.speed}"]`)?.classList.add("on");
loading = false;
select(team() ? S.cur : S.teams[0].id);
const q = new URLSearchParams(location.search);
if (q.has("mission") && J.MISSIONS[q.get("mission")]) { $("mission").value = q.get("mission"); $("mission").onchange(); }
fromHash();
window.webrobotStation = { rt, view, editor, sim, receive, get S() { return S; }, J };     // for the tests
