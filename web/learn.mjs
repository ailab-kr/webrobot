// The student guide (learn.html): grade levels, six hands-on labs, quizzes with badges, a printable certificate.
// Everything runs in the page; the missions link to the app (app.html?lesson=N).
import { drawHands } from "./hands.mjs";

const $ = (id) => document.getElementById(id);
const KEY = "webrobot.learn.v1";
drawHands($("storyHands"), { theme: "light", accent: "#f43f5e", labels: ["옛날 옛적 · 돌을 쥔 손", "오래전 · 도구를 쥔 손", "지금 · AI를 쓰는 손", "이제 · AI의 손"] });
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };
let st = { level: 1, badges: {}, name: "" };
try { st = { ...st, ...JSON.parse(localStorage.getItem(KEY)) }; } catch {}
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---- levels -------------------------------------------------------------------------------------------------------
function setLevel(l) {
  st.level = l; save();
  document.body.className = `l${l}`;
  document.querySelectorAll(".levels button").forEach((b) => { b.classList.toggle("on", +b.dataset.l === l); b.setAttribute("aria-pressed", String(+b.dataset.l === l)); });
  window.dispatchEvent(new Event("level"));
}
document.querySelectorAll(".levels button").forEach((b) => (b.onclick = () => setLevel(+b.dataset.l)));
setLevel(st.level);

// Robi's face next to every speech bubble
const face = $("robiFace").content;
document.querySelectorAll(".robi-face").forEach((el) => el.append(face.cloneNode(true)));

// ---- toast and confetti ---------------------------------------------------------------------------------------------
let toastT;
function toast(text) {
  const t = $("toast"); t.textContent = text; t.classList.add("show");
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), 2600);
}
const cf = $("confetti"), cx = cf.getContext("2d");
let bits = [];
function confetti() {
  if (still) return;
  cf.width = innerWidth; cf.height = innerHeight;
  const colors = ["#3b82f6", "#10b981", "#f59e0b", "#f43f5e", "#8b5cf6", "#06b6d4"];
  for (let i = 0; i < 140; i++) bits.push({ x: innerWidth / 2, y: innerHeight * 0.55, vx: (Math.random() - 0.5) * 16, vy: -Math.random() * 16 - 6, r: Math.random() * 6 + 4, c: colors[i % 6], a: Math.random() * 6, life: 1 });
  if (bits.length === 140) requestAnimationFrame(burst);
}
function burst() {
  cx.clearRect(0, 0, cf.width, cf.height);
  for (const b of bits) {
    b.vy += 0.45; b.x += b.vx; b.y += b.vy; b.a += 0.2; b.life -= 0.008;
    cx.save(); cx.globalAlpha = Math.max(0, b.life); cx.translate(b.x, b.y); cx.rotate(b.a); cx.fillStyle = b.c; cx.fillRect(-b.r / 2, -b.r / 4, b.r, b.r / 2); cx.restore();
  }
  bits = bits.filter((b) => b.life > 0 && b.y < cf.height + 40);
  if (bits.length) requestAnimationFrame(burst); else cx.clearRect(0, 0, cf.width, cf.height);
}

// ---- badges --------------------------------------------------------------------------------------------------------
function renderBadges() {
  const n = Object.keys(st.badges).length;
  $("badgeCount").textContent = n;
  document.querySelectorAll(".node[data-s]").forEach((a) => a.classList.toggle("done", !!st.badges[a.dataset.s]));
  $("c-stamps").textContent = [1, 2, 3, 4, 5, 6].map((s) => (st.badges[s] ? "🏅" : "⚪")).join("");
  $("certCard").style.boxShadow = n === 6 ? "8px 8px 0 #f59e0b, 0 0 0 6px #fde68a" : "";
}
function earn(stage) {
  if (st.badges[stage]) return;
  st.badges[stage] = true; save(); renderBadges(); confetti();
  const n = Object.keys(st.badges).length;
  toast(n === 6 ? "🏆 배지 6개 완성! 수료증에 금색 도장이 찍혔어요!" : `🏅 STAGE ${stage} 배지 획득! (${n}/6)`);
}

// ---- quizzes ---------------------------------------------------------------------------------------------------------
const QUIZ = {
  1: [
    { q: "로봇팔(SO-101)을 움직이는 모터는 모두 몇 개일까요?", o: ["4개", "5개", "6개", "8개"], a: 2, why: "관절 5개 + 집게 1개 = 모터 6개예요." },
    { q: "물건을 잡는 역할을 하는 부분은?", o: ["어깨", "팔꿈치", "손목 돌리기", "집게(그리퍼)"], a: 3, why: "집게가 열리고 닫히며 물건을 잡아요." },
  ],
  2: [
    { q: "확인 숫자(체크섬)는 왜 필요할까요?", o: ["편지를 예쁘게 꾸미려고", "편지가 중간에 망가졌는지 알려고", "모터 속도를 높이려고", "전기를 아끼려고"], a: 1, why: "숫자가 하나라도 바뀌면 체크섬이 안 맞아서 모터가 무시해요." },
    { q: "바이트 하나로 나타낼 수 있는 가장 큰 수는?", o: ["9", "100", "255", "1000"], a: 2, why: "8비트 = 2⁸ = 256가지, 0부터 255까지예요." },
  ],
  3: [
    { q: "부드러운 움직임에서 속도가 가장 느린 때는?", o: ["출발할 때와 도착할 때", "한가운데", "항상 같아요", "도착 직전만"], a: 0, why: "천천히 출발해서 가운데서 빠르고, 천천히 멈춰요." },
    { q: "갑자기 출발하고 멈추면 어떤 문제가 생길까요?", o: ["배터리가 충전돼요", "물건이 흔들리고 쏟아져요", "로봇이 더 정확해져요", "아무 일도 없어요"], a: 1, why: "갑작스런 속도 변화(큰 가속도)가 충격을 만들어요." },
  ],
  4: [
    { q: "'손끝 위치'에서 '관절 각도'를 계산하는 것을 무엇이라고 할까요?", o: ["순기구학", "역기구학", "체크섬", "보간"], a: 1, why: "거꾸로(逆) 계산해서 역기구학, IK라고 해요." },
    { q: "팔 길이보다 먼 곳을 목표로 주면?", o: ["팔이 늘어나요", "닿을 수 없어요(해가 없음)", "더 빨리 가요", "목표가 가까워져요"], a: 1, why: "삼각형을 만들 수 없어서 계산에 답이 없어요." },
  ],
  5: [
    { q: "사람의 시범을 보고 따라 배우는 AI 방법은?", o: ["모방 학습", "체크섬", "보간", "순기구학"], a: 0, why: "시범 데이터로 배우는 것을 모방 학습이라고 해요." },
    { q: "로봇이 더 잘 배우려면 무엇이 필요할까요?", o: ["더 큰 화면", "좋은 시범 데이터를 많이", "더 무거운 팔", "더 긴 케이블"], a: 1, why: "AI의 실력은 데이터의 양과 질에서 나와요." },
  ],
  6: [
    { q: "GPU가 많은 계산을 빨리 하는 이유는?", o: ["계산 일꾼이 아주 많아서 동시에 해요", "전기를 많이 써서", "화면이 커서", "인터넷이 빨라서"], a: 0, why: "수천 개의 일꾼(스레드)이 같은 일을 다른 데이터로 동시에 해요." },
    { q: "GPU가 특히 잘하는 일은?", o: ["한 가지 복잡한 판단", "같은 계산을 아주 많은 데이터에 반복", "파일 저장", "키보드 입력 받기"], a: 1, why: "그래픽과 AI처럼 같은 계산이 많을 때 강해요." },
  ],
};
for (const box of document.querySelectorAll(".quiz")) {
  const s = +box.dataset.stage, qs = QUIZ[s], right = new Set();
  qs.forEach((item, qi) => {
    const div = document.createElement("div"); div.className = "q";
    div.innerHTML = `<b>Q${qi + 1}. ${item.q}</b><div class="opts">${item.o.map((o, i) => `<button data-i="${i}">${"ABCD"[i]}. ${o}</button>`).join("")}</div><div class="why"></div>`;
    div.querySelectorAll("button").forEach((b) => (b.onclick = () => {
      const ok = +b.dataset.i === item.a;
      b.classList.remove("wrong"); void b.offsetWidth;
      if (ok) div.querySelectorAll(".wrong").forEach((x) => x.classList.remove("wrong"));   // the right answer clears the red
      b.classList.add(ok ? "right" : "wrong");
      div.querySelector(".why").textContent = ok ? `⭕ 정답! ${item.why}` : "❌ 다시 생각해 봐요. 로비의 설명에 힌트가 있어요!";
      if (ok) { right.add(qi); if (right.size === qs.length) earn(s); }
    }));
    box.append(div);
  });
}

// ---- glossary --------------------------------------------------------------------------------------------------------
const WORDS = [
  ["⚙️", "서보 모터", "목표 각도를 받으면 그 각도로 돌아가고, 지금 각도를 알려 주는 모터"],
  ["🦴", "관절", "로봇팔이 꺾이거나 도는 마디. 관절마다 모터가 하나씩"],
  ["📦", "패킷", "정해진 모양으로 묶은 숫자(바이트) 편지"],
  ["✅", "체크섬", "편지가 망가지지 않았는지 확인하는 숫자"],
  ["🎢", "보간", "출발과 도착 사이의 중간 위치를 채워 넣기"],
  ["📐", "역기구학", "손끝 위치에서 관절 각도를 계산하는 방법 (IK)"],
  ["🗂️", "데이터셋", "기록한 시범을 모아 둔 표. AI의 교과서"],
  ["🧠", "모방 학습", "사람의 시범을 보고 따라 배우는 AI"],
  ["⚡", "GPU", "계산 일꾼이 수천 개인 칩. 같은 계산을 동시에"],
  ["🐧", "리눅스", "로봇과 서버에서 많이 쓰는 운영체제. WebRobot은 탭 안에서 돌려요"],
];
$("flips").innerHTML = WORDS.map(([e, w, d]) => `<button class="flip" aria-label="${w}: ${d}"><div class="in"><div class="f"><div><i>${e}</i>${w}</div></div><div class="b">${d}</div></div></button>`).join("");
document.querySelectorAll(".flip").forEach((f) => (f.onclick = () => f.classList.toggle("on")));

// ---- certificate -----------------------------------------------------------------------------------------------------
const nameIn = $("c-name");
nameIn.value = st.name || "";
const showName = () => { $("c-show").textContent = nameIn.value.trim() || "탐험가"; st.name = nameIn.value.trim(); save(); };
nameIn.oninput = showName; showName();
const d = new Date(); $("c-date").textContent = `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`;
$("c-print").onclick = () => window.print();
renderBadges();

// a canvas sized to its CSS width, drawn in CSS pixels
function fit(canvas) {
  const r = canvas.getBoundingClientRect(), k = devicePixelRatio || 1, ar = canvas.height / canvas.width;
  const w = r.width || canvas.width, h = w * (canvas.dataset.ar ? +canvas.dataset.ar : ar);
  canvas.dataset.ar = canvas.dataset.ar || ar;
  canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
  const g = canvas.getContext("2d"); g.setTransform(k, 0, 0, k, 0, 0);
  return { g, w, h };
}
const pointer = (canvas, e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
const onVisible = (el, fn) => new IntersectionObserver(([e]) => fn(e.isIntersecting)).observe(el);

// =================================================================================================================
// STAGE 1: the 3D arm and six sliders
// =================================================================================================================
const JOINTS = [
  ["🙆 몸 돌리기", "shoulder_pan", -110, 110], ["💪 어깨", "shoulder_lift", -100, 100], ["🦾 팔꿈치", "elbow_flex", -100, 90],
  ["✋ 손목 굽히기", "wrist_flex", -100, 100], ["🔄 손목 돌리기", "wrist_roll", -150, 150], ["🤏 집게", "gripper", 0, 80],
];
const q = [0, 0, 0, 0, 0, 20];
$("sliders").innerHTML = JOINTS.map(([label, name, lo, hi], i) =>
  `<label>${label}<span id="jv${i}"></span><input type="range" min="${lo}" max="${hi}" value="${q[i]}" data-i="${i}" aria-label="${label} (${name})"></label>`).join("");
const jText = (i) => {
  const deg = q[i], steps = Math.round(2048 + (deg * 4096) / 360);
  $(`jv${i}`).textContent = st.level === 3 ? `${deg}° = ${steps} 스텝` : `${deg}°`;
};
JOINTS.forEach((_, i) => jText(i));
window.addEventListener("level", () => JOINTS.forEach((_, i) => jText(i)));
let arm = null, touched = false;
const BALL = [16, 10, 8];
document.querySelectorAll("#sliders input").forEach((s) => (s.oninput = () => { q[+s.dataset.i] = +s.value; jText(+s.dataset.i); arm?.setJoints(q); }));
$("j-reset").onclick = () => {
  [0, 0, 0, 0, 0, 20].forEach((v, i) => { q[i] = v; document.querySelector(`#sliders input[data-i="${i}"]`).value = v; jText(i); });
  arm?.setJoints(q);
};
onVisible($("arm3d"), async (vis) => {
  if (!vis || arm) return;
  try {
    const { createArm3D } = await import("./arm3d.mjs");
    arm = createArm3D($("arm3d"), { showcase: true, zoom: 0.62 });
    arm.setTrailMode("fade"); arm.setJoints(q);
    arm.setTargets([BALL]); arm.markTarget(0, "next");
    const check = () => {
      const t = arm.state.tip;
      if (!touched && Math.hypot(t.x - BALL[0], t.y - BALL[1], t.z - BALL[2]) < 2.5) {
        touched = true; arm.markTarget(0, "hit");
        $("j-goal").innerHTML = "🎉 <b>성공!</b> 여러 관절을 함께 움직여야 손끝이 원하는 곳에 가요. 이걸 자동으로 계산하는 게 STAGE 4의 역기구학이에요!";
        confetti();
      }
      requestAnimationFrame(check);
    };
    check();
  } catch (e) { $("arm3d").innerHTML = '<span class="hint">이 브라우저에서는 3D를 그릴 수 없어요 😢</span>'; }
});

// =================================================================================================================
// STAGE 2: build a packet, send it, read the reply
// =================================================================================================================
let pid = 1, cmd = "ping";
$("p-ids").innerHTML = [1, 2, 3, 4, 5, 6].map((i) => `<button class="pill${i === 1 ? " on" : ""}" data-id="${i}" style="--c:#06b6d4">${i}번</button>`).join(" ");
const hex = (b) => b.toString(16).toUpperCase().padStart(2, "0");
const chk = (bytes) => (~bytes.reduce((s, b) => s + b, 0)) & 0xff;
function packet() {
  const body = cmd === "ping" ? [pid, 2, 0x01] : [pid, 4, 0x02, 56, 2];
  return [0xff, 0xff, ...body, chk(body)];
}
const LABEL = (i, n) => {
  if (i < 2) return ["시작", "#64748b"];
  if (i === 2) return ["모터 번호", "#3b82f6"];
  if (i === 3) return ["길이", "#94a3b8"];
  if (i === 4) return ["할 일", "#10b981"];
  if (i === n - 1) return ["확인 숫자", "#f43f5e"];
  return ["데이터", "#f59e0b"];
};
function showBytes(el, bytes, bad = false) {
  el.innerHTML = bytes.map((b, i) => {
    const [label, color] = LABEL(i, bytes.length), wrong = bad && i === bytes.length - 1;
    const v = st.level === 1 ? b : hex(b);
    return `<div class="byte"><b style="background:${wrong ? "#7f1d1d" : color}">${v}</b><small>${wrong ? "😈 망가짐" : label}</small></div>`;
  }).join("");
}
const drawPacket = () => showBytes($("p-bytes"), packet());
document.querySelectorAll("#p-ids .pill").forEach((b) => (b.onclick = () => { pid = +b.dataset.id; document.querySelectorAll("#p-ids .pill").forEach((x) => x.classList.toggle("on", x === b)); drawPacket(); }));
document.querySelectorAll("[data-cmd]").forEach((b) => (b.onclick = () => { cmd = b.dataset.cmd; document.querySelectorAll("[data-cmd]").forEach((x) => x.classList.toggle("on", x === b)); drawPacket(); }));
window.addEventListener("level", drawPacket);
drawPacket();
let sending = false;
$("p-send").onclick = () => {
  if (sending) return;
  sending = true;
  const bad = $("p-break").checked, p = packet();
  if (bad) { p[p.length - 1] = (p[p.length - 1] + 37) & 0xff; showBytes($("p-bytes"), p, true); }
  const env = $("p-env"), wire = env.parentElement;
  env.textContent = "✉️"; env.style.transition = "none"; env.style.left = "50px"; void env.offsetWidth;
  env.style.transition = ""; env.style.left = `${wire.clientWidth - 90}px`;
  $("p-reply").textContent = "📮 보내는 중…";
  setTimeout(() => {
    if (bad) {
      env.textContent = "❓";
      $("p-reply").innerHTML = `🦾 ${pid}번 모터: <i>(확인 숫자가 안 맞아요… 이 편지는 무시!)</i> → 대답이 없어요. 통신 오류를 이렇게 알아내요.`;
      setTimeout(() => { sending = false; drawPacket(); }, 800);
      return;
    }
    env.textContent = "💌"; env.style.left = "50px";
    const pos = 2048 + pid * 37, lo = pos & 0xff, hi = pos >> 8;
    const body = cmd === "ping" ? [pid, 2, 0] : [pid, 4, 0, lo, hi];
    const reply = [0xff, 0xff, ...body, chk(body)];
    setTimeout(() => {
      const div = document.createElement("div"); div.className = "bytes"; showBytes(div, reply);
      const deg = ((pos - 2048) * 360) / 4096;
      const say = cmd === "ping" ? `🦾 ${pid}번 모터: "네, 저 여기 있어요!" 👋`
        : st.level === 1 ? `🦾 ${pid}번 모터: "지금 제 위치는 ${pos}이에요!" (약 ${deg.toFixed(1)}도)`
          : `🦾 위치 = ${hex(hi)}×256 + ${hex(lo)} = ${pos} 스텝 ≈ ${deg.toFixed(1)}° (리틀 엔디언: 낮은 바이트 ${hex(lo)}가 먼저)`;
      $("p-reply").innerHTML = say; $("p-reply").append(div);
      sending = false;
    }, 1000);
  }, 1000);
};

// =================================================================================================================
// STAGE 3: carry milk two ways: linear (constant speed) and smooth (minimum jerk)
// =================================================================================================================
{
  const cv = $("milk"); let { g, w, h } = fit(cv);
  addEventListener("resize", () => ({ g, w, h } = fit(cv)));
  // f: position 0..1 over s = t / T; df: its slope (the speed). Constant speed jumps at both ends; minimum jerk does not.
  const T = 2.2, lanes = [
    { name: "직선 (같은 속도)", c: "#f43f5e", f: (s) => s, df: (s) => (s > 0 && s < 1 ? 1 : 0) },
    { name: "부드러운 (가감속)", c: "#10b981", f: (s) => s * s * s * (10 - 15 * s + 6 * s * s), df: (s) => 30 * s * s * (1 - s) * (1 - s) },
  ];
  let t0 = null, drops = [], spilled = [0, 0], prev = 0;
  const state = lanes.map(() => ({ x: 60, v: 0, tilt: 0 }));
  function draw(now) {
    const t = t0 === null ? 0 : Math.min(T + 0.6, (now - t0) / 1000);
    const dt = Math.max(1 / 240, Math.min(0.1, (now - prev) / 1000)); prev = now;   // the real time between frames
    g.clearRect(0, 0, w, h);
    const x0 = 60, x1 = w - 70, laneH = (h - 90) / 2;
    lanes.forEach((L, k) => {
      const y = 28 + k * laneH, ground = y + laneH - 22;
      g.fillStyle = "#334155"; g.font = "700 14px Pretendard Variable, sans-serif"; g.fillText(L.name, 12, y + 4);
      g.strokeStyle = "#e2e8f0"; g.lineWidth = 6; g.beginPath(); g.moveTo(x0, ground + 18); g.lineTo(x1, ground + 18); g.stroke();
      g.fillStyle = "#cbd5e1"; g.fillText("🏁", x1 - 8, ground + 8);
      const s = t0 === null ? 0 : Math.min(1, t / T), x = x0 + (x1 - x0 - 40) * L.f(s);
      const S = state[k], v = t0 === null ? 0 : ((x1 - x0 - 40) / T) * L.df(s), acc = (v - S.v) / dt;
      // minimum jerk peaks near 650 px/s^2 here; constant speed jumps from 0 to full speed in one frame
      if (t0 !== null && Math.abs(acc) > 1500 && t < T + 0.1) {
        for (let i = 0; i < 4; i++) drops.push({ x: x + 14, y: ground - 40, vx: -Math.sign(acc) * (2 + Math.random() * 3), vy: -Math.random() * 3, k });
        spilled[k] += 4;
      }
      S.tilt += (Math.max(-28, Math.min(28, -acc / 60)) - S.tilt) * 0.25; S.x = x; S.v = v;
      // the hand and the cup
      g.save(); g.translate(x + 14, ground);
      g.fillStyle = "#94a3b8"; g.fillRect(-26, 6, 52, 10);
      g.rotate((S.tilt * Math.PI) / 180);
      g.fillStyle = "#e0f2fe"; g.strokeStyle = "#1f2638"; g.lineWidth = 2.5;
      g.beginPath(); g.moveTo(-14, -44); g.lineTo(14, -44); g.lineTo(11, 4); g.lineTo(-11, 4); g.closePath(); g.fill();
      g.fillStyle = "#ffffff"; g.beginPath(); g.moveTo(-13, -32); g.lineTo(13, -32); g.lineTo(11, 4); g.lineTo(-11, 4); g.closePath(); g.fill(); g.stroke();
      g.restore();
      // speed graph
      g.fillStyle = L.c; g.globalAlpha = 0.9;
      g.fillRect(x0, y + 12, Math.min(160, Math.abs(v) / 4), 6); g.globalAlpha = 1;
      g.fillStyle = "#64748b"; g.font = "600 12px ui-monospace, monospace"; g.fillText(`속도 ${Math.round(Math.abs(v) / 10)}`, x0 + 166, y + 19);
    });
    for (const d of drops) { d.vy += 0.4; d.x += d.vx; d.y += d.vy; }
    drops = drops.filter((d) => d.y < h);
    g.fillStyle = "#bae6fd"; for (const d of drops) { g.beginPath(); g.arc(d.x, d.y, 3.2, 0, 7); g.fill(); }
    $("m-score").textContent = `흘린 우유: 직선 ${spilled[0]}방울 · 부드러운 ${spilled[1]}방울`;
    if (t0 !== null && t >= T + 0.6 && !drops.length) {
      t0 = null;
      $("m-score").textContent += spilled[1] < spilled[0] ? "  → 부드러운 쪽 승리! 🥛" : "";
    }
    if (t0 !== null || drops.length) requestAnimationFrame(draw);
  }
  $("m-go").onclick = () => { if (t0 !== null) return; spilled = [0, 0]; drops = []; state.forEach((S) => Object.assign(S, { x: 60, v: 0, tilt: 0 })); t0 = prev = performance.now(); requestAnimationFrame(draw); };
  requestAnimationFrame(draw);
  window.addEventListener("level", () => requestAnimationFrame(draw));
}

// =================================================================================================================
// STAGE 4: a two-link arm on the page, inverse kinematics to wherever you tap; collect the stars
// =================================================================================================================
// the 2-link arm used by stages 4 and 5: base at (bx, by), lengths in CSS px
function twoLink(w, h) {
  const s = Math.min(w / 640, h / 400), L1 = 135 * s, L2 = 115 * s, bx = w * 0.5, by = h - 40 * s;
  return {
    L1, L2, bx, by, s,
    ik(x, y) {   // screen point -> angles (elbow up) or null; dx right, dy up
      const dx = x - bx, dy = by - y, d2 = dx * dx + dy * dy;
      const c = (d2 - L1 * L1 - L2 * L2) / (2 * L1 * L2);
      if (c < -1 || c > 1 || dy < -10 * s) return null;
      const t2 = -Math.acos(c), t1 = Math.atan2(dy, dx) - Math.atan2(L2 * Math.sin(t2), L1 + L2 * Math.cos(t2));
      return [t1, t2];
    },
    joints([t1, t2]) {
      const ex = bx + L1 * Math.cos(t1), ey = by - L1 * Math.sin(t1);
      return [[bx, by], [ex, ey], [ex + L2 * Math.cos(t1 + t2), ey - L2 * Math.sin(t1 + t2)]];
    },
    draw(g, ang, color = "#3b82f6") {
      const [b, e, t] = this.joints(ang);
      g.fillStyle = "#cbd5e1"; g.fillRect(bx - 34 * s, by, 68 * s, 16 * s);
      g.lineCap = "round";
      for (const [p, q, wd] of [[b, e, 22], [e, t, 17]]) {
        g.strokeStyle = "#1f2638"; g.lineWidth = (wd + 5) * s; g.beginPath(); g.moveTo(...p); g.lineTo(...q); g.stroke();
        g.strokeStyle = color; g.lineWidth = wd * s; g.beginPath(); g.moveTo(...p); g.lineTo(...q); g.stroke();
      }
      for (const [p, r] of [[b, 15], [e, 12]]) { g.fillStyle = "#fde68a"; g.strokeStyle = "#1f2638"; g.lineWidth = 3; g.beginPath(); g.arc(...p, r * s, 0, 7); g.fill(); g.stroke(); }
      g.fillStyle = "#f43f5e"; g.beginPath(); g.arc(...t, 7 * s, 0, 7); g.fill();
      return t;
    },
  };
}
{
  const cv = $("ik"); let { g, w, h } = fit(cv), A = twoLink(w, h);
  // stars as (fraction of the reach, angle in degrees) around the base, so every one can be reached
  const STARS = [[0.88, 48], [0.62, 142], [0.42, 28], [0.78, 100]];
  let stars, ang = [1.2, -1.4], goal = null, bad = null, got = 0;
  const place = () => stars.forEach((s) => { const R = (A.L1 + A.L2) * s.r, a = (s.a * Math.PI) / 180; s.x = (A.bx + R * Math.cos(a)) / w; s.y = (A.by - R * Math.sin(a)) / h; });
  const reset = () => { stars = STARS.map(([r, a]) => ({ r, a, got: false })); place(); got = 0; goal = null; bad = null; ang = [1.2, -1.4]; $("ik-goal").innerHTML = "⭐ 화면을 눌러 손끝을 보내세요. 별 <b>0 / 4</b>"; };
  reset();
  addEventListener("resize", () => { ({ g, w, h } = fit(cv)); A = twoLink(w, h); place(); });
  cv.addEventListener("pointerdown", (e) => {
    const [x, y] = pointer(cv, e), a = A.ik(x, y);
    if (a) { goal = a; bad = null; } else { bad = { x, y, t: performance.now() }; }
  });
  $("ik-reset").onclick = reset;
  function frame(now) {
    if (goal) { ang = ang.map((v, i) => v + (goal[i] - v) * 0.12); }
    g.clearRect(0, 0, w, h);
    // reach: the ring of points the tip can touch
    g.setLineDash([6, 8]); g.strokeStyle = "#93c5fd"; g.lineWidth = 2;
    g.beginPath(); g.arc(A.bx, A.by, A.L1 + A.L2, Math.PI, 0); g.stroke(); g.setLineDash([]);
    g.fillStyle = "#94a3b8"; g.font = "600 12.5px Pretendard Variable, sans-serif"; g.fillText("팔이 닿는 한계", A.bx + (A.L1 + A.L2) * 0.62, A.by - (A.L1 + A.L2) * 0.82);
    for (const s of stars) {
      const sx = s.x * w, sy = s.y * h;
      g.font = `${s.got ? 26 : 30}px sans-serif`; g.textAlign = "center"; g.globalAlpha = s.got ? 0.35 : 1;
      g.fillText(s.got ? "✨" : "⭐", sx, sy + 10); g.globalAlpha = 1; g.textAlign = "left";
    }
    const tip = A.draw(g, ang, "#f59e0b");
    for (const s of stars) {
      if (!s.got && Math.hypot(tip[0] - s.x * w, tip[1] - s.y * h) < 20 * A.s) {
        s.got = true; got++;
        $("ik-goal").innerHTML = got === stars.length ? "🎉 <b>별 4개 모두 모았어요!</b> 각도는 하나도 직접 정하지 않았는데, 역기구학이 다 계산했어요." : `⭐ 좋아요! 별 <b>${got} / ${stars.length}</b>`;
        if (got === stars.length) confetti();
      }
    }
    if (bad && now - bad.t < 1200) {
      g.strokeStyle = "#f43f5e"; g.lineWidth = 4; const r = 12;
      g.beginPath(); g.moveTo(bad.x - r, bad.y - r); g.lineTo(bad.x + r, bad.y + r); g.moveTo(bad.x + r, bad.y - r); g.lineTo(bad.x - r, bad.y + r); g.stroke();
      g.fillStyle = "#f43f5e"; g.font = "800 14px Pretendard Variable, sans-serif"; g.fillText("닿지 않아요!", bad.x + 16, bad.y - 10);
    }
    // the readout, by level
    const d1 = Math.round((ang[0] * 180) / Math.PI), d2 = Math.round((ang[1] * 180) / Math.PI);
    g.fillStyle = "#1f2638"; g.font = "700 14px ui-monospace, monospace";
    const lines = st.level === 1 ? [`어깨 ${d1}°  팔꿈치 ${d2}°`]
      : st.level === 2 ? [`θ1(어깨) = ${d1}°`, `θ2(팔꿈치) = ${d2}°`, `손끝 = (${Math.round(tip[0] - A.bx)}, ${Math.round(A.by - tip[1])})`]
        : [`θ1 = ${d1}°, θ2 = ${d2}°`, `d = ${Math.round(Math.hypot(tip[0] - A.bx, A.by - tip[1]))}, L1 = ${Math.round(A.L1)}, L2 = ${Math.round(A.L2)}`, `cos θ2 = ${Math.cos(ang[1]).toFixed(3)}`];
    lines.forEach((l, i) => g.fillText(l, 14, 24 + i * 20));
    if (st.level === 3) {   // the triangle the law of cosines uses
      g.setLineDash([4, 5]); g.strokeStyle = "#8b5cf6"; g.lineWidth = 2; g.beginPath(); g.moveTo(A.bx, A.by); g.lineTo(...tip); g.stroke(); g.setLineDash([]);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

// =================================================================================================================
// STAGE 5: draw a path (the demonstration), the arm replays it (IK on every recorded point)
// =================================================================================================================
{
  const cv = $("draw"); let { g, w, h } = fit(cv), A = twoLink(w, h);
  let rec = [], recording = false, t0 = 0, play = null, speed = 1, ang = [1.4, -1.6];
  addEventListener("resize", () => { ({ g, w, h } = fit(cv)); A = twoLink(w, h); });
  const inReach = (x, y) => !!A.ik(x, y);
  cv.addEventListener("pointerdown", (e) => {
    if (play) return;
    cv.setPointerCapture(e.pointerId);
    rec = []; recording = true; t0 = performance.now();
    add(e);
  });
  const add = (e) => {
    const [x, y] = pointer(cv, e);
    if (inReach(x, y)) rec.push({ t: (performance.now() - t0) / 1000, x, y });
  };
  cv.addEventListener("pointermove", (e) => { if (recording) add(e); });
  cv.addEventListener("pointerup", () => {
    if (!recording) return;
    recording = false;
    $("d-play").disabled = rec.length < 5;
    showData();
  });
  function showData() {
    if (!rec.length) { $("d-data").textContent = ""; return; }
    const dur = rec.at(-1).t || 0.001, hz = Math.round(rec.length / dur);
    $("d-data").textContent = st.level === 1 ? `📝 점 ${rec.length}개를 기록했어요!`
      : `📝 데이터 ${rec.length}줄 · ${dur.toFixed(1)}초 · 초당 ${hz}번 기록` + (st.level === 3 ? ` · 첫 줄 (t=${rec[0].t.toFixed(2)}, x=${Math.round(rec[0].x - A.bx)}, y=${Math.round(A.by - rec[0].y)})` : "");
  }
  window.addEventListener("level", showData);
  $("d-play").onclick = () => { if (rec.length < 5) return; play = { start: performance.now(), drawn: [] }; $("d-goal").textContent = "🤖 로봇이 기록을 보고 똑같이 따라 그리는 중…"; };
  $("d-fast").onclick = () => { speed = speed === 1 ? 2 : 1; $("d-fast").classList.toggle("on", speed === 2); };
  $("d-clear").onclick = () => { rec = []; play = null; $("d-play").disabled = true; showData(); $("d-goal").textContent = "✍️ 회색 영역 안에 마우스(손가락)로 그림을 그려 보세요. 로봇이 기록해요!"; };
  function frame(now) {
    g.clearRect(0, 0, w, h);
    // the reachable area
    g.fillStyle = "#f1f5f9"; g.beginPath(); g.arc(A.bx, A.by, A.L1 + A.L2 - 2, Math.PI, 0); g.fill();
    // the demonstration (dashed) and what the robot drew (solid)
    if (rec.length) {
      g.strokeStyle = "#fda4af"; g.lineWidth = 3; g.setLineDash([6, 6]); g.beginPath(); rec.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.stroke(); g.setLineDash([]);
      if (st.level >= 2) { g.fillStyle = "#f43f5e"; for (const p of rec) g.fillRect(p.x - 1.5, p.y - 1.5, 3, 3); }
    }
    let target = null;
    if (play) {
      const t = ((now - play.start) / 1000) * speed;
      let k = rec.findIndex((p) => p.t > t); if (k === -1) k = rec.length - 1;
      target = rec[k];
      play.drawn.push([target.x, target.y]);
      if (t > rec.at(-1).t + 0.3) { play.done = true; }
    }
    if (target) { const a = A.ik(target.x, target.y); if (a) ang = a; }
    if (play?.drawn.length) { g.strokeStyle = "#f43f5e"; g.lineWidth = 4; g.beginPath(); play.drawn.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.stroke(); }
    A.draw(g, ang, "#f43f5e");
    if (recording) { g.fillStyle = "#f43f5e"; g.font = "800 15px Pretendard Variable, sans-serif"; g.fillText(`● 기록 중  ${rec.length}`, 14, 26); }
    if (play?.done) { play = null; $("d-goal").innerHTML = "🎉 <b>따라 하기 성공!</b> 이렇게 모은 시범이 AI의 데이터셋이 돼요. 다른 그림도 가르쳐 볼까요?"; }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

// =================================================================================================================
// STAGE 6: 384 problems, solved by 1 worker (the CPU) or many at once (the GPU)
// =================================================================================================================
{
  const cv = $("gpu"); let { g, w, h } = fit(cv);
  addEventListener("resize", () => ({ g, w, h } = fit(cv)));
  const COLS = 24, ROWS = 16, N = COLS * ROWS, STEP = 0.025;          // seconds per problem per worker
  const COUNTS = [1, 2, 4, 8, 16, 32, 64, 128, 384];
  let workers = 1, solved = new Float32Array(N).fill(-1), t0 = null, best = {};
  const label = () => { $("g-wlabel").textContent = workers === 1 ? "1명 (CPU)" : workers === N ? "384명 (GPU)" : `${workers}명`; };
  const setW = (k) => { $("g-workers").value = k; workers = COUNTS[k]; label(); };
  $("g-workers").oninput = () => setW(+$("g-workers").value);
  $("g-cpu").onclick = () => setW(0); $("g-gpu").onclick = () => setW(8);
  const hue = (i) => (workers === 1 ? 262 : (i % workers) * (360 / Math.min(workers, 36)));
  function frame(now) {
    const t = t0 === null ? 0 : (now - t0) / 1000;
    g.clearRect(0, 0, w, h);
    const pad = 10, cw = (w - pad * 2) / COLS, ch = (h - pad * 2 - 26) / ROWS;
    let done = 0;
    for (let i = 0; i < N; i++) {
      const round = Math.floor(i / workers), finish = (round + 1) * STEP;
      if (t0 !== null && t >= finish && solved[i] < 0) solved[i] = finish;
      if (solved[i] >= 0) done++;
      const x = pad + (i % COLS) * cw, y = pad + 26 + Math.floor(i / COLS) * ch;
      const age = solved[i] >= 0 ? Math.min(1, (t - solved[i]) * 4) : 0;
      g.fillStyle = solved[i] >= 0 ? `hsl(${hue(i)} 80% ${72 - age * 14}%)` : "#eef2f7";
      g.beginPath(); g.roundRect(x + 1.5, y + 1.5, cw - 3, ch - 3, 4); g.fill();
    }
    const total = Math.ceil(N / workers) * STEP;
    g.fillStyle = "#1f2638"; g.font = "800 15px Pretendard Variable, sans-serif";
    g.fillText(`푼 문제 ${done} / ${N}   ⏱ ${(t0 === null ? 0 : Math.min(t, total)).toFixed(2)}초`, pad, 18);
    if (t0 !== null && done === N) {
      t0 = null; best[workers] = total;
      const rows = Object.entries(best).sort((a, b) => a[0] - b[0]).map(([k, v]) => `<span>${+k === 1 ? "🧑 1명" : +k === N ? "⚡ 384명" : `👥 ${k}명`} <b>${v.toFixed(2)}초</b></span>`).join("");
      $("g-stats").innerHTML = rows + (best[1] && best[N] ? `<span>🚀 친구가 많으니 <b>${Math.round(best[1] / best[N])}배</b> 빨라요! (진짜 GPU는 레슨 10에서 약 80배)</span>` : "");
      if (best[1] && best[N]) confetti();
    }
    if (t0 !== null) requestAnimationFrame(frame);
  }
  $("g-go").onclick = () => { if (t0 !== null) return; solved.fill(-1); t0 = performance.now(); requestAnimationFrame(frame); };
  label(); requestAnimationFrame(frame);
}

window.webrobotLearn = { get state() { return st; } };
