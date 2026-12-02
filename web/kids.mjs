// The student edition (kids.html): the same engine as the full app (runtime.mjs: Linux in the tab, the simulator or
// a real SO-101 over Web Serial, the lessons in guest/lessons), with a K-12 interface in the student guide's style:
// a mission map, a mission card written for the chosen grade, big run and stop buttons, a light editor, the robot's
// output with Robi explaining errors in plain words, hand-guiding sliders, stars for finished missions.
import { createRuntime, applyViewLine, toDeg } from "./runtime.mjs";
import { LESSONS } from "./lessons.mjs";
import { Workspace } from "./workspace.mjs";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
const params = new URLSearchParams(location.search);

// ---- the missions, for students --------------------------------------------------------------------------------
// story: the elementary text (the other grades read the lesson's own goal); try1: an elementary challenge;
// stage: the student guide's stage about the same idea
const KIDS = [
  { e: "📨", c: "#06b6d4", name: "모터에게 말 걸기", story: "숫자로 된 편지를 보내서 모터 6개가 대답하는지 확인해요. 모터가 보낸 숫자를 하나씩 읽어 봐요.", try1: "출력에 나온 '모델' 숫자를 찾아보세요. 모터마다 같은가요?", stage: 2 },
  { e: "📏", c: "#3b82f6", name: "관절 각도 읽기", story: "▶ 실행한 다음, 3D 화면 아래 '✋ 손으로 움직이기' 슬라이더를 밀어 보세요. 로봇이 읽은 각도가 따라 바뀌어요!", try1: "몸 돌리기 슬라이더를 끝까지 밀면 몇 도가 나오나요?", stage: 1 },
  { e: "🦾", c: "#10b981", name: "관절 움직이기", story: "팔을 '툭' 움직이는 방법과 '스르륵' 움직이는 방법을 비교해요. 어느 쪽이 더 부드러운가요?", try1: "코드에서 ANGLE 숫자를 70으로 바꾸고 다시 실행해 보세요.", stage: 3 },
  { e: "👋", c: "#f59e0b", name: "인사하는 로봇", story: "로봇이 손을 흔들고 꾸벅 인사해요. 동작은 '자세'를 차례로 이어 붙여서 만들어요.", try1: "HELLO 목록의 숫자를 바꿔서 손을 더 크게 흔들게 해 보세요.", stage: 3 },
  { e: "❤️", c: "#f43f5e", name: "공중에 그림 그리기", story: "로봇 손끝이 공중에 하트를 그려요. 3D 화면에 남는 선을 보세요!", try1: "SHAPE를 \"star\"로 바꾸면 무엇을 그릴까요?", stage: 4 },
  { e: "📦", c: "#f97316", name: "물건 옮기기", story: "주황색 상자를 집어서 파란 자리로 옮겨요. 성공하면 자리가 초록색으로 바뀌어요!", try1: "성공하면 📦 상자 버튼으로 상자를 되돌리고 한 번 더!", stage: 4 },
  { e: "🎬", c: "#8b5cf6", name: "따라 하는 로봇", story: "녹화가 시작되면 슬라이더로 팔을 움직여 보여 주세요. 로봇이 똑같이 따라 해요!", try1: "슬라이더 두 개를 번갈아 움직여서 춤을 가르쳐 보세요.", stage: 5 },
  { e: "🤗", c: "#ec4899", name: "LeRobot 연결", story: "AI 로봇을 만들 때 쓰는 진짜 도구 LeRobot으로 팔을 읽어요.", try1: "출력의 숫자 6줄이 각각 어느 관절인지 찾아보세요.", stage: 5 },
  { e: "🎉", c: "#eab308", name: "로봇 쇼", story: "지금까지 배운 걸 모두 모은 53초짜리 공연! 3D 화면을 돌려 가며 보세요.", try1: "BPM 숫자를 160으로 바꾸면 춤이 어떻게 될까요?", stage: 6 },
  { e: "⚡", c: "#7c3aed", name: "GPU 두뇌 대결", story: "빛나는 공을 15초 동안 몇 개나 터치할까? CPU 뇌와 GPU 뇌가 대결해요!", try1: "결과 화면에서 GPU가 몇 개 더 터치했는지 세어 보세요.", stage: 6 },
];
// missions to start with, by grade (the others stay open, a little faded)
const RECOMMEND = { 1: [2, 3, 4, 5, 6, 9, 10], 2: [1, 2, 3, 4, 5, 6, 7, 9, 10], 3: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] };
const LEVEL_NAME = { 1: "초등", 2: "중등", 3: "고등" };
const JOINTS = [["🙆 몸 돌리기", -110, 110], ["💪 어깨", -100, 100], ["🦾 팔꿈치", -100, 90], ["✋ 손목 굽히기", -100, 100], ["🔄 손목 돌리기", -150, 150], ["🤏 집게", -10, 80]];

// ---- grade level (shared with the student guide) ----------------------------------------------------------------------
const guide = store.get("webrobot.learn.v1", { level: 1 });
let level = guide.level || 1;
function setLevel(l) {
  level = l; store.set("webrobot.learn.v1", { ...store.get("webrobot.learn.v1", {}), level: l });
  document.body.className = `l${l}`;
  document.querySelectorAll(".levels button").forEach((b) => { b.classList.toggle("on", +b.dataset.l === l); b.setAttribute("aria-pressed", String(+b.dataset.l === l)); });
  $("recNote").textContent = `${LEVEL_NAME[l]} 추천 미션이 진하게 보여요`;
  renderMap(); renderMission();
}
document.querySelectorAll(".levels button").forEach((b) => (b.onclick = () => setLevel(+b.dataset.l)));
const face = $("robiFace").content;
document.querySelectorAll(".robi-face").forEach((el) => el.append(face.cloneNode(true)));

// ---- output: the program's lines; the Linux log only with "자세히 보기" ----------------------------------------------
const out = $("out"), log = [];
let phase = "idle";          // "boot" while Linux starts, "run" while a program runs
function addOut(text, kind) {
  log.push({ text, kind });
  if (log.length > 4000) log.splice(0, 1000);
  if (kind === "prog" || kind === "err" || $("detail").checked) {
    const atEnd = out.scrollTop + out.clientHeight >= out.scrollHeight - 4;
    const span = document.createElement("span");
    span.className = { err: "err", cmd: "dim", sys: "dim", note: "note" }[kind] || "";
    span.textContent = text;
    out.append(span);
    if (atEnd) out.scrollTop = out.scrollHeight;
  }
}
function redrawOut() {
  out.textContent = "";
  for (const { text, kind } of log.slice(-1500)) if (kind === "prog" || kind === "err" || $("detail").checked) {
    const span = document.createElement("span"); span.className = { err: "err", cmd: "dim", sys: "dim", note: "note" }[kind] || ""; span.textContent = text; out.append(span);
  }
  out.scrollTop = out.scrollHeight;
}
$("detail").onchange = redrawOut;
$("clearOut").onclick = () => { log.length = 0; out.textContent = ""; };
let runErr = [];             // the program's error output, for Robi to explain
function print(text, color) {
  text = text.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, "");
  if (phase !== "run") return addOut(text, color === "#f85149" ? "err" : "sys");
  if (color === "#8b949e") return addOut(text, "cmd");
  if (color === "#f0883e" || color === "#f85149") { runErr.push(text); return addOut(text, "err"); }
  addOut(text, "prog");
}
const robi = (html, kind = "") => { const b = $("robi"); b.innerHTML = html; b.className = `bubble ${kind}`; };

// ---- status pill and the wake-up screen -------------------------------------------------------------------------------
const KID_STATE = { "로봇 연결 중": "로봇 찾는 중", "Linux 부팅 중": "로봇 깨우는 중", "패키지 확인 중": "도구 챙기는 중", "패키지 준비 중": "도구 설치하는 중",
  "브리지 연결 중": "로봇과 연결하는 중", "준비 완료": "준비 완료!", "실행 중": "움직이는 중", "오류": "문제가 생겼어요" };
function state(text, kind = "") { $("status").className = `pill status ${kind}`; $("statusText").textContent = KID_STATE[text] ?? text; }
const KID_STEPS = [["robot", "🔌 로봇 연결"], ["boot", "🐧 리눅스 깨우기"], ["tools", "🧰 도구 챙기기"], ["bridge", "🔗 로봇과 잇기"]];
const stepOf = (id) => (["apt-update", "apt-install", "pip"].includes(id) ? "tools" : id);
const li = (id) => document.querySelector(`#steps li[data-id="${id}"]`);
const progress = {
  begin() {
    $("choices").hidden = true; $("steps").hidden = false;
    $("steps").innerHTML = KID_STEPS.map(([id, n]) => `<li data-id="${id}">${n}</li>`).join("");
    const last = store.get("webrobot.lastBoot", null);
    $("wakeTitle").textContent = "로봇을 깨우는 중… ⏰";
    $("wakeText").textContent = last ? `지난번에는 ${last.seconds}초 걸렸어요. 조금만 기다려 줘!` : "처음에는 30~40초쯤 걸려요. 다음부터는 금방이에요!";
  },
  start(id) {
    const s = stepOf(id);
    for (const [k] of KID_STEPS) { if (k === s) break; const el = li(k); if (el && !el.classList.contains("fail")) el.className = "done"; }
    if (li(s)) li(s).className = "active";
  },
  finish() {}, skip(id) { const el = li(stepOf(id)); if (el) el.className = "done"; }, prebuilt() {}, activity() {},
  end(ok, installed) {
    if (ok) {
      KID_STEPS.forEach(([k]) => (li(k).className = "done"));
      store.set("webrobot.lastBoot", { seconds: Math.round((performance.now() - bootT0) / 1000), installed });
    } else document.querySelector("#steps li.active")?.classList.replace("active", "fail");
  },
};
let bootT0 = 0;

// ---- the engine ------------------------------------------------------------------------------------------------------
const rt = createRuntime({
  print, state, progress,
  say: (m) => addOut(`\n▶ ${m}\n`, "note"),
  busy(on) { $("run").disabled = on; $("stop").disabled = !on; $("reset").disabled = on; },
});

async function wake(src) {
  if (rt.booting) return rt.booting;          // first: rt.vm is set halfway through a boot
  if (rt.vm) return true;
  if (src !== "sim" && !("serial" in navigator)) {
    robi("이 브라우저에서는 진짜 로봇을 연결할 수 없어요 😢 <b>크롬</b>이나 <b>엣지</b>에서 열어 주세요. 화면 속 로봇은 바로 쓸 수 있어요!", "warn");
    return false;
  }
  phase = "boot"; bootT0 = performance.now();
  robi("로봇을 깨우고 있어! 탭 안에서 진짜 리눅스 컴퓨터가 켜지는 중이야 🐧", "warn");
  const ok = await rt.boot(src);
  phase = "idle";
  if (ok) {
    $("where").textContent = src === "sim" ? "화면 속 로봇" : "진짜 로봇 (USB)";
    setTimeout(() => { $("wake").hidden = true; }, 600);
    robi(`로봇이 깼어! 🎉 이제 <b>▶ 실행</b>을 눌러 <b>${esc(KIDS[cur].name)}</b> 미션을 시작해 봐!`, "ok");
  } else {
    $("choices").hidden = false; $("steps").hidden = true;
    $("wakeTitle").textContent = "다시 해 볼까요?"; $("wakeText").textContent = "로봇을 고르고 다시 눌러 주세요.";
    robi("로봇을 깨우지 못했어. 진짜 로봇이면 USB 연결과 장치 선택 창을 확인해 줘. 안 되면 <b>화면 속 로봇</b>으로 해 보자!", "bad");
  }
  return ok;
}
document.querySelectorAll("#choices .choice").forEach((b) => (b.onclick = () => wake(b.dataset.src)));

// ---- the 3D view and the hand-guiding sliders --------------------------------------------------------------------------
let view = null;
import("./arm3d.mjs").then(({ createArm3D }) => { view = createArm3D($("view")); window.webrobotView = view; }).catch((e) => console.error("3D view:", e));
function showBanner(text) {
  const el = $("viewBanner"), [title = "", big = "", small = ""] = text.split("|");
  el.hidden = !text;
  el.innerHTML = `<div class="t">${esc(title)}</div><div class="b">${esc(big)}</div><div class="s">${esc(small)}</div>`;
}
// a short screen (a 768 px school laptop): fold the hand sliders so the code and the robot's output fit; the missions
// that use them (2 reading angles, 7 teaching by showing) keep them open
{ const k = Number(params.get("lesson")) || store.get("webrobot.kids.lesson", 2); if (innerHeight < 820 && k !== 2 && k !== 7) $("hands").open = false; }
$("clearTrail").onclick = () => { view?.clearTrail(); view?.clearCloud(); view?.setTargets([]); showBanner(""); };
$("resetScene").onclick = () => view?.resetScene();
$("resetCam").onclick = () => view?.resetCamera();
$("sliders").innerHTML = JOINTS.map(([n, lo, hi], i) => `<label>${n}<span id="jv${i}">0°</span><input type="range" min="${lo}" max="${hi}" value="0" data-i="${i}" disabled aria-label="${n}"></label>`).join("");
const sliders = [...document.querySelectorAll("#sliders input")];
for (const s of sliders) s.oninput = () => rt.moveByHand(+s.dataset.i + 1, Math.round(2048 + (+s.value * 4096) / 360));
setInterval(() => {
  const steps = rt.jointSteps(), deg = steps.map(toDeg);
  let free = 0;
  sliders.forEach((s, i) => {
    const can = rt.handFree(i + 1); if (can) free++;
    s.disabled = !can;
    if (document.activeElement !== s || !can) s.value = Math.round(deg[i]);
    $(`jv${i}`).textContent = `${Math.round(deg[i])}°`;
  });
  $("handsNote").textContent = !rt.vm ? "로봇을 깨우면 슬라이더로 팔을 움직일 수 있어요."
    : rt.source !== "sim" ? "진짜 로봇은 손으로 직접 움직여요. 슬라이더는 각도를 보여 줘요."
      : free ? "지금은 로봇이 쉬는 중! 슬라이더를 밀어 팔을 움직여 보세요." : "프로그램이 팔을 잡고 있어요. 끝나면 다시 움직일 수 있어요.";
  if (view) {
    view.setJoints(deg);
    const { tip, cube } = view.state;
    $("tip").textContent = `손끝 x ${tip.x.toFixed(0)} · y ${tip.y.toFixed(0)} · z ${tip.z.toFixed(0)} cm` + (cube.held ? " · 상자 잡음!" : cube.onTarget ? " · ✓ 도착!" : "");
  }
}, 33);

// ---- missions: map, card, editor ----------------------------------------------------------------------------------------
const ws = new Workspace(new URL("../guest/", import.meta.url).href);
const done = new Set(store.get("webrobot.done", []));
// the student edition has missions for the first KIDS.length lessons; the later ones (two arms, calibration,
// imitation learning) live in the full app
if (Number(params.get("lesson")) > KIDS.length) location.replace(`app.html?lesson=${Number(params.get("lesson"))}`);
let cur = Math.max(0, Math.min(KIDS.length - 1, (Number(params.get("lesson")) || store.get("webrobot.kids.lesson", 2)) - 1));
let editor = null;
const pathOf = (k) => `lessons/${LESSONS[k].file}`;

function renderMap() {
  $("nodes").innerHTML = KIDS.map((m, k) => {
    const rec = RECOMMEND[level].includes(k + 1);
    return `<button class="node${k === cur ? " on" : ""}${done.has(pathOf(k)) ? " done" : ""}${rec ? "" : " later"}" data-k="${k}" style="--c:${m.c}" title="${esc(m.name)}">` +
      `<span class="dot">${m.e}<span class="no">${k + 1}</span></span><span class="lbl">${esc(m.name)}</span></button>`;
  }).join("");
  document.querySelectorAll(".node").forEach((b) => (b.onclick = () => openMission(+b.dataset.k)));
  $("stars").textContent = KIDS.filter((_, k) => done.has(pathOf(k))).length;
}
function renderMission() {
  const m = KIDS[cur], l = LESSONS[cur], p = pathOf(cur);
  const tags = `${l.moves ? '<span class="tag move">팔이 움직여요</span>' : '<span class="tag">읽기만 해요</span>'}${done.has(p) ? '<span class="tag done">★ 완료</span>' : ""}`;
  $("mission").style.setProperty("--c", m.c);
  $("mission").innerHTML =
    `<div class="kick">MISSION ${cur + 1} / ${KIDS.length}</div>` +
    `<h2><span class="em">${m.e}</span>${esc(m.name)} ${tags}</h2>` +
    `<div class="lv l1"><p>${esc(m.story)}</p><div class="try">${esc(m.try1)}</div></div>` +
    `<div class="lv l2"><p>${esc(l.goal)}</p><div class="try">${esc(l.try)}</div></div>` +
    `<div class="lv l3"><p>${esc(l.goal)}</p><p style="font-size:14px;color:var(--dim)">핵심 개념: ${l.tags.map(esc).join(" · ")}</p><div class="try">${esc(l.try)}</div></div>` +
    `<div class="nav">${cur > 0 ? `<button class="btn soft" data-go="${cur - 1}">← ${esc(KIDS[cur - 1].name)}</button>` : ""}` +
    `${cur < KIDS.length - 1 ? `<button class="btn soft" data-go="${cur + 1}">${esc(KIDS[cur + 1].name)} →</button>` : ""}` +
    `<a href="learn.html#s${m.stage}" target="_blank" rel="noopener">📘 가이드에서 원리 보기</a></div>`;
  document.querySelectorAll("#mission [data-go]").forEach((b) => (b.onclick = () => openMission(+b.dataset.go)));
  $("fileName").textContent = l.file;
  $("edited").hidden = !ws.edited(p);
  $("reset").disabled = rt.busy || !ws.edited(p);
}
function openMission(k) {
  if (rt.busy) { robi("지금은 로봇이 움직이는 중이야. <b>■ 멈춤</b>을 누르거나 끝날 때까지 기다려 줘!", "warn"); return; }
  cur = k; store.set("webrobot.kids.lesson", k + 1);
  editor?.open(pathOf(k), ws.read(pathOf(k)));
  editor?.clearError();
  renderMap(); renderMission();
  if (rt.vm) robi(`${KIDS[k].e} <b>${esc(KIDS[k].name)}</b> 미션! 준비되면 <b>▶ 실행</b>을 눌러 봐.`);
}
$("reset").onclick = () => {
  const p = pathOf(cur);
  if (!ws.edited(p) || !confirm("고친 코드를 버리고 처음 코드로 돌아갈까요?")) return;
  ws.reset(p); editor?.reset(p, ws.read(p)); renderMission();
  robi("처음 코드로 돌려놨어! 👍");
};

// ---- Robi explains what happened --------------------------------------------------------------------------------------
function explain(errLines, errAt) {
  const text = errLines.join("");
  const last = text.trim().split("\n").filter((s) => /^\w*(Error|Exception)\b|^KeyboardInterrupt/.test(s.trim())).at(-1)?.trim() ?? "";
  const where = errAt ? ` (<b class="err">${errAt.line}번째 줄</b>)` : "";
  const [type, ...rest] = last.split(":"), msg = rest.join(":").trim();
  if (/out of reach/.test(text)) return `로봇 손이 닿지 않는 곳이야${where}! 숫자를 조금 작게(가깝게) 해 볼까?`;
  const why = {
    SyntaxError: "코드 모양(문법)이 틀렸어. 괄호 ( ), 따옴표 \" \", 콜론 : 이 짝이 맞는지 봐 줘.",
    IndentationError: "줄 앞의 빈칸(들여쓰기)이 맞지 않아. 위아래 줄과 칸을 맞춰 봐.",
    TabError: "줄 앞에 탭과 빈칸이 섞여 있어. 빈칸으로만 맞춰 봐.",
    NameError: `모르는 이름이 있어${msg.match(/'([^']+)'/) ? `: <b>${esc(msg.match(/'([^']+)'/)[1])}</b>` : ""}. 글자를 잘못 쓰지 않았는지 확인해 봐.`,
    TypeError: "값의 종류가 맞지 않아. 숫자가 들어갈 자리에 글자가 있거나, 괄호 안의 개수가 다를 수 있어.",
    ValueError: "값이 알맞지 않아. 숫자가 너무 크거나 작지 않은지 봐 줘.",
    ZeroDivisionError: "0으로 나누면 안 돼!",
    KeyError: "목록(사전)에 없는 이름을 찾았어. 관절 이름 철자를 확인해 봐.",
    IndexError: "목록의 범위를 벗어났어. 몇 번째를 찾는지 확인해 봐.",
    ModuleNotFoundError: "불러올 도구(모듈)를 찾지 못했어. import 줄의 철자를 확인해 봐.",
  }[type.trim()];
  return `앗, 문제가 생겼어${where}. ${why ?? `<b>${esc(type || "오류")}</b>: ${esc(msg || "아래 빨간 글자를 확인해 봐.")}`}<br><small>빨간 줄을 고치고 다시 ▶ 실행해 보자. 어려우면 <b>↺ 처음 코드로</b>!</small>`;
}

// ---- run and stop -------------------------------------------------------------------------------------------------------------
async function askSafety() {
  const d = $("safety");
  return new Promise((resolve) => { d.onclose = () => resolve(d.returnValue === "yes"); d.showModal(); });
}
async function run() {
  if (rt.busy) return;
  if (!(await wake(rt.source ?? "sim"))) return;
  const l = LESSONS[cur], p = pathOf(cur), real = rt.source === "serial" || rt.source === "serial2";
  if (l.needs === "lerobot" && !rt.hasLeRobot) return robi("이 미션은 WebRobot 이미지에서만 할 수 있어. 다른 미션을 골라 줘!", "warn");
  if (real && l.moves && !(await askSafety())) return robi("좋아, 준비되면 다시 눌러 줘! 안전이 먼저야 🦺", "warn");
  editor?.clearError();
  view?.clearTrail(); view?.clearCloud(); view?.setTargets([]); showBanner(""); view?.setTrailMode("fade");
  log.length = 0; out.textContent = ""; runErr = [];
  phase = "run";
  robi(`${KIDS[cur].e} 실행 중! 3D 화면을 봐 봐 👀`, "warn");
  const r = await rt.runFile(ws, p, { real, label: `python3 ${l.file}`, onView: (line) => applyViewLine(line, view, showBanner) });
  phase = "idle";
  if (r.ok) {
    const first = !done.has(p);
    done.add(p); store.set("webrobot.done", [...done]);
    robi(first ? `🎉 <b>미션 성공!</b> 별 하나 획득! ⭐ ${esc(KIDS[cur].name)} 완료. ${cur < KIDS.length - 1 ? `다음은 <b>${esc(KIDS[cur + 1].name)}</b>!` : "모든 미션 완료!"}<br><small>💡 도전 과제처럼 숫자를 바꿔서 다시 해 봐도 좋아.</small>`
      : `잘했어! 👏 다시 성공! 이번엔 코드를 조금 바꿔서 해 볼까?`, "ok");
    if (first) confetti();
    renderMap(); renderMission();
  } else if (r.stopped) {
    robi("멈췄어! ■ 팔은 처음 자세로 돌아가고 힘을 풀었어. 다시 하려면 <b>▶ 실행</b>!", "warn");
  } else {
    if (r.errAt?.path === p) editor?.gotoError(r.errAt.line);
    robi(explain(runErr, r.errAt?.path === p ? r.errAt : null), "bad");
  }
}
$("run").onclick = run;
$("stop").onclick = () => rt.stop();
document.addEventListener("keydown", (e) => {
  if (e.defaultPrevented) return;
  if (e.key === "F5" && !e.shiftKey) { e.preventDefault(); run(); }
  else if (e.key === "F5" && e.shiftKey) { e.preventDefault(); rt.stop(); }
});

// ---- confetti ---------------------------------------------------------------------------------------------------------------
const cf = $("confetti"), cx = cf.getContext("2d");
let bits = [];
function confetti() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  cf.width = innerWidth; cf.height = innerHeight;
  const colors = ["#3b82f6", "#10b981", "#f59e0b", "#f43f5e", "#8b5cf6", "#06b6d4"], start = !bits.length;
  for (let i = 0; i < 140; i++) bits.push({ x: innerWidth / 2, y: innerHeight * 0.5, vx: (Math.random() - 0.5) * 16, vy: -Math.random() * 16 - 6, r: Math.random() * 6 + 4, c: colors[i % 6], a: Math.random() * 6, life: 1 });
  if (start) requestAnimationFrame(burst);
}
function burst() {
  cx.clearRect(0, 0, cf.width, cf.height);
  for (const b of bits) { b.vy += 0.45; b.x += b.vx; b.y += b.vy; b.a += 0.2; b.life -= 0.008; cx.save(); cx.globalAlpha = Math.max(0, b.life); cx.translate(b.x, b.y); cx.rotate(b.a); cx.fillStyle = b.c; cx.fillRect(-b.r / 2, -b.r / 4, b.r, b.r / 2); cx.restore(); }
  bits = bits.filter((b) => b.life > 0 && b.y < cf.height + 40);
  if (bits.length) requestAnimationFrame(burst); else cx.clearRect(0, 0, cf.width, cf.height);
}

// ---- start ----------------------------------------------------------------------------------------------------------------------
state("로봇이 자는 중");
await ws.load();
try {
  const { createEditor } = await import("./editor.mjs");
  editor = createEditor($("editor"), {
    light: true,
    onChange: (p, text) => { if (!ws.exists(p)) return; ws.write(p, text); $("edited").hidden = !ws.edited(p); $("reset").disabled = rt.busy || !ws.edited(p); },
    onRun: run, onStop: () => rt.stop(),
  });
  window.webrobotEditor = editor;
} catch (e) { addOut(`편집기를 불러오지 못했어요: ${e}\n`, "err"); }
setLevel(level);
openMission(cur);
robi(`안녕! 나는 <b>로비</b>야 👋 먼저 왼쪽에서 <b>로봇을 깨워</b> 줘. 그다음 미션을 골라 <b>▶ 실행</b>!`);
window.webrobotKids = { rt, get mission() { return cur + 1; }, get done() { return [...done]; } };
