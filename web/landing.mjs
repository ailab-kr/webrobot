// The landing page: the SO-101 from the app (arm3d.mjs, showcase mode) follows the pointer with the same inverse
// kinematics as guest/lessons/so101.py, touches the balls a click drops, and draws a rainbow trail. Plus the page's
// scroll reveals, the lesson path (from lessons.mjs), the typed code and the GPU race.
import { createArm3D, GEOM } from "./arm3d.mjs";
import { LESSONS } from "./lessons.mjs";
import { drawHands } from "./hands.mjs";

drawHands(document.getElementById("handsrow"), { theme: "dark", accent: "#ff8a3d" });

const $ = (id) => document.getElementById(id);
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---- nav: solid once the page scrolls ------------------------------------------------------------------------
const nav = $("nav");
const onScroll = () => nav.classList.toggle("solid", scrollY > 24);
addEventListener("scroll", onScroll, { passive: true }); onScroll();

// ---- reveals and counters ----------------------------------------------------------------------------------------
const seen = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { e.target.classList.add("in"); seen.unobserve(e.target); }
}, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
const watch = () => document.querySelectorAll(".reveal:not(.in)").forEach((el) => seen.observe(el));

for (const el of document.querySelectorAll("[data-count]")) {
  const to = Number(el.dataset.count), unit = el.querySelector("small")?.outerHTML || "";
  if (still || to === 0) continue;
  el.innerHTML = `0${unit}`;
  new IntersectionObserver(([e], o) => {
    if (!e.isIntersecting) return;
    o.disconnect();
    const t0 = performance.now(), D = 1400;
    const tick = (now) => {
      const s = Math.min(1, (now - t0) / D), v = Math.round(to * (1 - Math.pow(1 - s, 3)));
      el.innerHTML = `${v}${unit}`;
      if (s < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, { threshold: 0.5 }).observe(el);
}

// the feature cards: a glow that follows the pointer
for (const c of document.querySelectorAll(".card")) {
  c.addEventListener("pointermove", (e) => {
    const r = c.getBoundingClientRect();
    c.style.setProperty("--mx", `${e.clientX - r.left}px`); c.style.setProperty("--my", `${e.clientY - r.top}px`);
  });
}

// ---- the lesson path ---------------------------------------------------------------------------------------------
const LEVEL = [["기초", "#4ce0ff"], ["동작", "#4f8cff"], ["데이터와 AI", "#a06bff"], ["종합과 심화", "#ff8a3d"]];
const levelOf = (n) => (n <= 3 ? 0 : n <= 6 ? 1 : n <= 8 ? 2 : 3);
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
$("path").innerHTML = LESSONS.map((l, i) => {
  const [name, color] = LEVEL[levelOf(i + 1)];
  return `<div class="lesson reveal${i % 5 ? ` d${Math.min(3, i % 5)}` : ""}" style="--c:${color}" title="${esc(l.goal)}">
    <div class="num">${String(i + 1).padStart(2, "0")}</div><h4>${esc(l.title)}</h4><div class="short">${esc(l.short)}</div>
    <div class="lvl"><i></i>${name}</div></div>`;
}).join("");
watch();

// ---- the typed code ------------------------------------------------------------------------------------------------
const CODE = [
  ["cm", "# 시뮬레이터에서도, 실제 로봇에서도 똑같이"], ["", "\n"],
  ["kw", "from"], ["", " so101 "], ["kw", "import"], ["", " Arm\n\n"],
  ["kw", "with"], ["", " "], ["fn", "Arm"], ["", "() "], ["kw", "as"], ["", " arm:\n"],
  ["", "    arm."], ["fn", "go"], ["", "("], ["num", "28"], ["", ", "], ["num", "0"], ["", ", "], ["num", "15"], ["", ")      "], ["cm", "# 손끝을 (28, 0, 15) cm로"], ["", "\n"],
  ["", "    arm."], ["fn", "gripper"], ["", "("], ["num", "40"], ["", ")        "], ["cm", "# 그리퍼 열기"], ["", "\n"],
  ["", "    arm."], ["fn", "go"], ["", "("], ["num", "18"], ["", ", "], ["num", "6"], ["", ", "], ["num", "3"], ["", ", pitch="], ["num", "180"], ["", ")\n"],
  ["", "    arm."], ["fn", "gripper"], ["", "("], ["num", "0"], ["", ")         "], ["cm", "# 잡기"], ["", "\n"],
  ["", "    "], ["fn", "print"], ["", "("], ["str", "\"잡았다!\""], ["", ", arm."], ["fn", "read"], ["", "())\n"],
];
const pre = $("codePre");
const full = CODE.map(([c, t]) => (c ? `<span class="${c}">${esc(t)}</span>` : esc(t))).join("");
if (still) pre.innerHTML = full;
else {
  new IntersectionObserver(([e], o) => {
    if (!e.isIntersecting) return;
    o.disconnect();
    const total = CODE.reduce((n, [, t]) => n + t.length, 0);
    let shown = 0;
    const step = () => {
      shown = Math.min(total, shown + 2);
      let left = shown, html = "";
      for (const [c, t] of CODE) {
        if (left <= 0) break;
        const part = esc(t.slice(0, left)); left -= t.length;
        html += c ? `<span class="${c}">${part}</span>` : part;
      }
      pre.innerHTML = html + '<span class="caret"></span>';
      if (shown < total) setTimeout(step, 22);
    };
    step();
  }, { threshold: 0.4 }).observe(pre);
}

// ---- the GPU race ----------------------------------------------------------------------------------------------------
new IntersectionObserver(([e], o) => {
  if (!e.isIntersecting) return;
  o.disconnect();
  const most = 23;
  for (const f of document.querySelectorAll("#race .fill")) {
    const n = Number(f.dataset.n);
    f.innerHTML = "<i></i>".repeat(n);
    f.style.width = n ? `${Math.max(6, (n / most) * 100)}%` : "0";
    if (!n) f.style.padding = "0";
  }
  for (const v of document.querySelectorAll("#race .val")) {
    const to = Number(v.dataset.v), t0 = performance.now();
    const tick = (now) => {
      const s = still ? 1 : Math.min(1, (now - t0) / 2400);
      v.innerHTML = `${Math.round(to * (1 - Math.pow(1 - s, 3)))}<small>개</small>`;
      if (s < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
}, { threshold: 0.35 }).observe($("race"));

// ---- the arm in the hero ---------------------------------------------------------------------------------------------
const { H, S, L1, L2, L3 } = GEOM;
/** so101.ik(): tip (x, y, z) cm, pitch from straight up -> joint degrees, or null when out of reach. */
function ik(x, y, z, pitch) {
  const pan = (Math.atan2(y, x) * 180) / Math.PI, r = Math.hypot(x, y), p = (pitch * Math.PI) / 180;
  const dx = r - S - L3 * Math.sin(p), dz = z - L3 * Math.cos(p) - H;      // from the shoulder axis
  const c = (dx * dx + dz * dz - L1 * L1 - L2 * L2) / (2 * L1 * L2);
  if (c < -1 || c > 1) return null;
  const b = -Math.acos(c), a1 = Math.atan2(dz, dx) - Math.atan2(L2 * Math.sin(b), L1 + L2 * Math.cos(b));
  const t1 = 90 - (a1 * 180) / Math.PI, t2 = 90 - ((a1 + b) * 180) / Math.PI;
  const q = [pan, t1, t2 - t1 - 90, pitch - t2];
  return q.every((d, i) => Math.abs(d) <= (i === 0 ? 150 : 115)) ? q : null;
}
/** The pose that puts the tip at (x, y, z), trying a few gripper angles; or the nearest reachable point toward it. */
function reach(x, y, z) {
  for (let s = 1; s > 0.3; s -= 0.04) {
    const px = x * s, py = y * s, pz = H + (z - H) * s;
    for (const pitch of [90, 70, 110, 130, 50, 150, 30, 170]) {
      const q = ik(px, py, pz, pitch);
      if (q) return { q, at: [px, py, pz] };
    }
  }
  return null;
}

const stage = $("stage");
let arm = null;
try { arm = createArm3D(stage, { showcase: true }); } catch (e) { console.warn("3D view unavailable:", e); stage.remove(); }

if (arm) {
  arm.setTrailMode("rainbow");
  const PLANE = 27;                                  // cm in front of the base: the plane the pointer moves on
  let mode = "auto", lastMove = -1e9, visible = true, gripper = 18, hits = 0;
  const balls = [];                                  // { at: [x, y, z], state, born }
  const redrawBalls = () => { arm.setTargets(balls.map((b) => b.at)); balls.forEach((b, k) => arm.markTarget(k, b.state)); };
  let goal = [0, 0, 0, 0];

  const ndc = (e) => {
    const r = stage.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1];
  };
  const toPoint = (e) => {
    const p = arm.pointOnPlane(...ndc(e), PLANE);
    if (!p) return null;
    return [PLANE, Math.max(-28, Math.min(28, p.y)), Math.max(1.5, Math.min(36, p.z))];
  };
  // follow the pointer anywhere over the hero, not only over the canvas
  const hero = document.querySelector(".hero");
  hero.addEventListener("pointermove", (e) => {
    const p = toPoint(e); if (!p) return;
    const r = reach(...p); if (!r) return;
    if (mode !== "reach") { mode = "follow"; goal = r.q; }
    lastMove = performance.now();
    $("hint").style.opacity = "0";
  });
  let down = null;
  stage.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
  stage.addEventListener("pointerup", (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;   // a drag turns the view
    const p = toPoint(e); if (!p) return;
    const r = reach(...p); if (!r) return;
    balls.push({ at: r.at, state: balls.some((b) => b.state === "next") ? "idle" : "next", born: performance.now() });
    if (balls.length > 8) balls.shift();
    redrawBalls();
    mode = "reach";
  });

  const tipBox = $("tipBox"), score = $("score");
  let t = 0, last = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (visible) {
      t += dt;
      const target = balls.find((b) => b.state === "next");
      if (mode === "reach" && target) {
        const r = reach(...target.at);
        if (r) goal = r.q;
        const tip = arm.state.tip;
        if (Math.hypot(tip.x - target.at[0], tip.y - target.at[1], tip.z - target.at[2]) < 1.6) {
          target.state = "hit"; target.hitAt = now; hits++; score.textContent = hits; gripper = 0;
          const next = balls.find((b) => b.state === "idle");
          if (next) next.state = "next"; else mode = "follow";
          redrawBalls();
        }
      } else if (mode === "reach") mode = "follow";
      if (mode === "follow" && now - lastMove > 3500) mode = "auto";
      if (mode === "auto" && !still) {
        // a slow figure eight on the plane in front of the arm
        const r = reach(PLANE + 2, 13 * Math.sin(t * 0.55), 17 + 8 * Math.sin(t * 1.1));
        if (r) goal = r.q;
      }
      // hit balls fade away after a moment
      const before = balls.length;
      for (let k = balls.length - 1; k >= 0; k--) if (balls[k].state === "hit" && now - balls[k].hitAt > 900) balls.splice(k, 1);
      if (balls.length !== before) redrawBalls();
      gripper += (22 + 14 * Math.sin(t * 2) - gripper) * Math.min(1, dt * 3);
      arm.setJoints([...goal, 0, Math.max(0, gripper)]);
      const tip = arm.state.tip;
      tipBox.innerHTML = `손끝 <b>x ${tip.x.toFixed(1)}</b> · <b>y ${tip.y.toFixed(1)}</b> · <b>z ${tip.z.toFixed(1)}</b> cm`;
    }
    requestAnimationFrame(loop);
  }
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(hero);
  requestAnimationFrame(loop);
  window.webrobotLanding = { arm, get balls() { return balls; }, get hits() { return hits; }, get mode() { return mode; } };
}
