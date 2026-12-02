// JOB programs: the vocational course's robot programs, in the style of an industrial teach pendant.
// A program is a list of taught points (six joint angles each; a move uses the first five, as a pendant's position
// leaves the gripper to its own I/O) and steps that use them:
//   MOVJ P1 1.5   move every joint to P1 together in 1.5 s (joint interpolation: the tip takes a curved path)
//   MOVL P2 1.0   move the gripper tip to P2 in a straight line (linear interpolation, inverse kinematics)
//   GRIP open|close 0.6   open or close the gripper
//   WAIT 0.5
// and a number of cycles (the whole list repeated). The same program runs three ways: animated in the browser's
// 3D twin (compile + sample, here), checked before a real run (check), and as Python on the real arm
// (toPython, with guest/lessons/jobkit.py). No DOM here: Node's tests import it too.

export const JOINTS = ["shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll", "gripper"];
export const JOINT_KO = ["몸통 회전", "어깨", "팔꿈치", "손목 굽힘", "손목 회전", "집게"];
// the ranges a program may use (degrees, the simulator's convention: the upright "L" pose is all zeros)
export const LIMITS = [[-110, 110], [-100, 100], [-100, 90], [-100, 110], [-150, 150], [0, 45]];
export const OPEN = 40, CLOSED = 0;
export const GRIP_WAIT = 0.4;                          // after closing: a real gripper closes after the command
export const G = { H: 11.66, S: 3.04, L1: 11.6, L2: 13.5, L3: 15.94 };   // so101.py's geometry (cm)
export const CUBE_AT = [14.1, 14.1], PLACE_AT = [14.1, -14.1];          // the 3D twin's cube and target pad
export const HOME = [0, -10, 0, 60, 0, 10];            // a ready pose (tip 25 cm out, 13 cm up): where the 3D twin starts
export const MAX = { points: 16, steps: 60, cycles: 5 };
const REAL_SLOWDOWN = 2;                              // so101.py moves a real arm at half speed

const rad = (d) => (d * Math.PI) / 180, deg = (r) => (r * 180) / Math.PI;
export const smooth = (s) => s * s * s * (10 - 15 * s + 6 * s * s);   // minimum jerk, as so101.py

/** Joint angles (degrees, six or four) -> the gripper tip {x, y, z} cm and its pitch (90 forward, 180 down). */
export function fk(q) {
  const t1 = q[1], t2 = t1 + 90 + q[2], t3 = t2 + q[3];
  const r = G.S + G.L1 * Math.sin(rad(t1)) + G.L2 * Math.sin(rad(t2)) + G.L3 * Math.sin(rad(t3));
  const z = G.H + G.L1 * Math.cos(rad(t1)) + G.L2 * Math.cos(rad(t2)) + G.L3 * Math.cos(rad(t3));
  return { x: r * Math.cos(rad(q[0])), y: r * Math.sin(rad(q[0])), z, pitch: t3 };
}
/** The wrist joint (where the gripper starts), for the table check. */
function wristZ(q) { const t1 = q[1], t2 = t1 + 90 + q[2]; return G.H + G.L1 * Math.cos(rad(t1)) + G.L2 * Math.cos(rad(t2)); }

/** Tip (x, y, z) cm with pitch -> [pan, lift, elbow, wrist] degrees (elbow up), or null when out of reach. */
export function ik(x, y, z, pitch = 90) {
  const pan = deg(Math.atan2(y, x)), r = Math.hypot(x, y), p = rad(pitch);
  const wr = r - G.L3 * Math.sin(p), wz = z - G.L3 * Math.cos(p);
  const dx = wr - G.S, dz = wz - G.H;
  const c = (dx * dx + dz * dz - G.L1 * G.L1 - G.L2 * G.L2) / (2 * G.L1 * G.L2);
  if (!(c >= -1 && c <= 1)) return null;
  const b = -Math.acos(c);
  const a1 = Math.atan2(dz, dx) - Math.atan2(G.L2 * Math.sin(b), G.L1 + G.L2 * Math.cos(b));
  const t1 = 90 - deg(a1), t2 = 90 - deg(a1 + b);
  return [pan, t1, t2 - t1 - 90, pitch - t2];
}
const within = (q) => q.every((v, i) => v >= LIMITS[i][0] - 1e-6 && v <= LIMITS[i][1] + 1e-6);
export const clampJoint = (i, v) => Math.max(LIMITS[i][0], Math.min(LIMITS[i][1], v));

// ---- the program ---------------------------------------------------------------------------------------------------
export const OPS = {
  MOVJ: { ko: "관절 이동", t: 1.5, help: "모든 관절이 함께 움직여 포인트로 (빠르고 부드럽지만 경로는 곡선)" },
  MOVL: { ko: "직선 이동", t: 1.5, help: "손끝이 직선으로 포인트까지 (집기·내려놓기처럼 정확한 접근에)" },
  GRIP: { ko: "집게", t: 0.6, help: "집게 열기/닫기" },
  WAIT: { ko: "대기", t: 0.5, help: "잠시 멈춤" },
};
export function emptyProgram(team = "1팀", mission = "pick") {
  return { v: 1, team, title: "", mission, cycles: 1, points: [], steps: [] };
}
const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
const NAME = /^[A-Za-z가-힣][A-Za-z0-9가-힣_]{0,11}$/;
/** A program from anywhere (a pasted code, an old version): only known fields, numbers in range. */
export function sanitize(p) {
  const out = emptyProgram(String(p?.team ?? "1팀").slice(0, 16), String(p?.mission ?? "pick").slice(0, 12));
  out.title = String(p?.title ?? "").slice(0, 40);
  out.cycles = Math.round(num(p?.cycles, 1, MAX.cycles, 1));
  const seen = new Set();
  for (const pt of (Array.isArray(p?.points) ? p.points : []).slice(0, MAX.points)) {
    const name = String(pt?.name ?? "");
    if (!NAME.test(name) || seen.has(name) || !Array.isArray(pt?.q) || pt.q.length !== 6) continue;
    seen.add(name);
    out.points.push({ name, q: pt.q.map((v, i) => Math.round(num(v, LIMITS[i][0] - 30, LIMITS[i][1] + 30, 0) * 10) / 10) });
  }
  for (const s of (Array.isArray(p?.steps) ? p.steps : []).slice(0, MAX.steps)) {
    const op = String(s?.op ?? "");
    if (!OPS[op]) continue;
    const st = { op, t: Math.round(num(s.t, 0.1, 10, OPS[op].t) * 10) / 10 };
    if (op === "MOVJ" || op === "MOVL") st.p = String(s.p ?? "");
    if (op === "GRIP") st.close = !!s.close;
    out.steps.push(st);
  }
  return out;
}
export function stepText(s) {
  if (s.op === "MOVJ" || s.op === "MOVL") return `${s.op} ${s.p} · ${s.t}초`;
  if (s.op === "GRIP") return `GRIP ${s.close ? "닫기" : "열기"} · ${s.t}초`;
  return `WAIT ${s.t}초`;
}
export function nextPointName(program) {
  for (let k = 1; ; k++) if (!program.points.some((p) => p.name === `P${k}`)) return `P${k}`;
}

// ---- compile: the program as timed segments, from a start pose --------------------------------------------------------
/** [{k: step index, cycle, op, t0, dur, from, to, a?, b?}], total seconds, errors. Positions as in the 3D twin. */
export function compile(program, start = HOME) {
  const pts = Object.fromEntries(program.points.map((p) => [p.name, p.q]));
  const segs = [], errors = [];
  let q = start.slice(), t = 0;
  for (let c = 0; c < program.cycles; c++) {
    program.steps.forEach((s, k) => {
      let to = q.slice();
      if (s.op === "MOVJ" || s.op === "MOVL") {
        if (!pts[s.p]) { if (c === 0) errors.push({ k, msg: `${k + 1}번 줄: 포인트 ${s.p || "(비어 있음)"}가 없어요` }); return; }
        to = [...pts[s.p].slice(0, 5), q[5]];           // a move keeps the gripper as it is: only GRIP changes it
      } else if (s.op === "GRIP") to[5] = s.close ? CLOSED : OPEN;
      const dur = s.op === "GRIP" && s.close ? s.t + GRIP_WAIT : s.t;
      const seg = { k, cycle: c, op: s.op, t0: t, dur, from: q.slice(), to };
      if (s.op === "MOVL") { seg.a = fk(q); seg.b = fk(to); }
      segs.push(seg);
      q = to; t += dur;
    });
  }
  return { segs, total: t, end: q, errors };
}
/** The pose s (0..1) through a segment; null when a straight line leaves the arm's reach. */
export function sample(seg, s) {
  const e = smooth(Math.max(0, Math.min(1, s)));
  const lerp = (a, b) => a + (b - a) * e;
  if (seg.op === "WAIT") return seg.from.slice();
  if (seg.op === "GRIP") {
    const g = Math.min(1, (s * seg.dur) / Math.max(0.05, seg.dur - (seg.to[5] === CLOSED ? GRIP_WAIT : 0)));
    const q = seg.from.slice(); q[5] = seg.from[5] + (seg.to[5] - seg.from[5]) * smooth(Math.min(1, g)); return q;
  }
  if (seg.op === "MOVJ") return seg.from.map((v, i) => lerp(v, seg.to[i]));
  const { a, b } = seg;
  const four = ik(lerp(a.x, b.x), lerp(a.y, b.y), lerp(a.z, b.z), lerp(a.pitch, b.pitch));
  if (!four) return null;
  // ik's pan comes from atan2: keep it on the same turn as the start (no 360 degree spin)
  while (four[0] - seg.from[0] > 180) four[0] -= 360;
  while (four[0] - seg.from[0] < -180) four[0] += 360;
  return [...four, lerp(seg.from[4], seg.to[4]), lerp(seg.from[5], seg.to[5])];
}
/** The pose at time t (seconds) of a compiled program, and the step running then. */
export function poseAt(compiled, t) {
  const seg = compiled.segs.find((s) => t < s.t0 + s.dur) ?? compiled.segs.at(-1);
  if (!seg) return { q: HOME.slice(), seg: null };
  return { q: sample(seg, (t - seg.t0) / seg.dur) ?? seg.to.slice(), seg };
}

// ---- the pre-run check (시운전 전 안전 검사) ---------------------------------------------------------------------------
/** { errors: [{k?, msg}], warnings: [{k?, msg}], total, realTotal }: errors block a real run. */
export function check(program, start = HOME) {
  const errors = [], warnings = [];
  if (!program.steps.length) errors.push({ msg: "프로그램이 비어 있어요. 포인트를 저장하고 MOVJ 줄을 추가하세요." });
  for (const p of program.points) {
    p.q.forEach((v, i) => {
      if (v < LIMITS[i][0] || v > LIMITS[i][1]) errors.push({ msg: `${p.name}: ${JOINT_KO[i]} ${v.toFixed(0)}°가 허용 범위(${LIMITS[i][0]}~${LIMITS[i][1]}°) 밖이에요` });
    });
    const tip = fk(p.q);
    if (tip.z < 0.3) errors.push({ msg: `${p.name}: 손끝이 책상 아래(z=${tip.z.toFixed(1)} cm)예요` });
  }
  const firstMove = program.steps.find((s) => s.op === "MOVJ" || s.op === "MOVL");
  if (firstMove?.op === "MOVL") errors.push({ k: program.steps.indexOf(firstMove), msg: "첫 이동은 MOVJ로 하세요: 실물 로봇은 어디서 출발할지 몰라 직선 경로를 보장할 수 없어요" });
  const c = compile(program, start);
  errors.push(...c.errors);
  if (c.errors.length) return { errors, warnings, total: c.total, realTotal: realSeconds(c) };
  let lastWarn = -1;
  for (const seg of c.segs) {
    if (seg.cycle > 0) break;                          // the other cycles repeat the first (from its end pose)
    const n = 24;
    let low = Infinity, unreachable = false;
    for (let i = 0; i <= n; i++) {
      const q = sample(seg, i / n);
      if (!q) { unreachable = true; break; }
      if (!within(q) && seg.op === "MOVL") { errors.push({ k: seg.k, msg: `${seg.k + 1}번 줄 ${seg.op}: 직선 경로 중간에 관절이 허용 범위를 넘어요. 중간 포인트를 추가하거나 MOVJ로 바꾸세요` }); break; }
      low = Math.min(low, fk(q).z, wristZ(q));
    }
    if (unreachable) errors.push({ k: seg.k, msg: `${seg.k + 1}번 줄 MOVL: 직선 경로가 팔이 닿지 않는 곳을 지나요. 중간 포인트를 추가하거나 MOVJ로 바꾸세요` });
    else if (low < 0.3) errors.push({ k: seg.k, msg: `${seg.k + 1}번 줄 ${seg.op}: 이동 중 손끝이 책상에 부딪혀요 (가장 낮은 곳 z=${low.toFixed(1)} cm). 위쪽 중간 포인트를 거쳐 가세요` });
    if (seg.op === "MOVJ" || seg.op === "MOVL") {
      const speed = Math.max(...seg.from.map((v, i) => Math.abs(seg.to[i] - v))) / seg.dur;   // deg/s, average
      if (speed > 240) errors.push({ k: seg.k, msg: `${seg.k + 1}번 줄: 너무 빨라요 (관절 평균 ${speed.toFixed(0)}°/s). 시간을 늘리세요` });
      else if (speed > 120 && seg.k !== lastWarn) { warnings.push({ k: seg.k, msg: `${seg.k + 1}번 줄: 빠른 이동 (${speed.toFixed(0)}°/s). 첫 실물 실행은 속도 25~50%로` }); lastWarn = seg.k; }
    }
  }
  const last = program.steps.at(-1);
  if (program.steps.length && program.points.length && !program.steps.some((s) => s.op === "MOVJ" || s.op === "MOVL")) warnings.push({ msg: "이동 줄이 없어요" });
  if (last && last.op === "GRIP" && last.close) warnings.push({ msg: "집게를 닫은 채로 끝나요. 물건을 놓고 끝내는지 확인하세요" });
  if (c.total > 90) warnings.push({ msg: `한 번 실행에 ${c.total.toFixed(0)}초: 실물은 그 두 배쯤 걸려요` });
  return { errors, warnings, total: c.total, realTotal: realSeconds(c) };
}
/** About how long the real arm takes (so101.py runs a real arm at half speed; waits are not stretched). */
export function realSeconds(c, speedPct = 100) {
  return c.segs.reduce((t, s) => t + (s.op === "WAIT" ? s.dur : (s.dur - (s.op === "GRIP" && s.to[5] === CLOSED ? GRIP_WAIT : 0)) * REAL_SLOWDOWN * (100 / speedPct) + (s.op === "GRIP" && s.to[5] === CLOSED ? GRIP_WAIT : 0)), 0);
}

// ---- sharing: a program as a short code or a link ---------------------------------------------------------------------
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
async function pipe(bytes, stream) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer()); }
/** "WR1." + the program, compressed: short enough to paste in a chat or a link. */
export async function encode(program) {
  const p = sanitize(program);
  const json = JSON.stringify({ ...p, points: p.points.map((x) => ({ name: x.name, q: x.q.map((v) => Math.round(v * 10) / 10) })) });
  return "WR1." + b64url(await pipe(new TextEncoder().encode(json), new CompressionStream("deflate-raw")));
}
/** A program from a code, or from a link carrying one (…#job=WR1.…); throws with a Korean message. */
export async function decode(text) {
  const m = String(text).match(/WR1\.([A-Za-z0-9_-]+)/);
  if (!m) throw new Error("제출 코드를 찾지 못했어요. 'WR1.'로 시작하는 코드나 링크를 붙여 넣으세요.");
  let json;
  try { json = new TextDecoder().decode(await pipe(unb64url(m[1]), new DecompressionStream("deflate-raw"))); }
  catch { throw new Error("코드가 잘렸거나 바뀌었어요. 처음부터 끝까지 다시 복사해 주세요."); }
  return sanitize(JSON.parse(json));
}

// ---- Python: what the real arm runs (guest/lessons/jobkit.py moves it) ---------------------------------------------------
const pyPose = (q) => "{" + JOINTS.slice(0, 5).map((n, i) => `"${n}": ${q[i].toFixed(1)}`).join(", ") + "}";   // the gripper: GRIP only
export function toPython(program) {
  const p = sanitize(program);
  const lines = [
    `# ${p.team}${p.title ? " · " + p.title : ""}: WebRobot JOB 프로그램을 파이썬으로 옮긴 코드`,
    "# 이 코드가 로봇 스테이션에서 진짜 로봇 팔을 움직입니다. (jobkit.py: so101.py 위의 작은 도우미)",
    "from jobkit import JobArm, step",
    "",
    "# 티칭한 포인트 (관절 각도, 도)",
    "P = {",
    ...p.points.map((x) => `    ${JSON.stringify(x.name)}: ${pyPose(x.q)},`),
    "}",
    "",
    "with JobArm() as arm:",
    `    for cycle in range(${p.cycles}):`,
  ];
  if (!p.steps.length) lines.push("        pass");
  p.steps.forEach((s, k) => {
    const call = s.op === "MOVJ" ? `arm.movj(P[${JSON.stringify(s.p)}], ${s.t})` : s.op === "MOVL" ? `arm.movl(P[${JSON.stringify(s.p)}], ${s.t})`
      : s.op === "GRIP" ? `arm.grip(${s.close ? "closed=True" : "closed=False"}, seconds=${s.t})` : `arm.wait(${s.t})`;
    lines.push(`        step(${k}, ${JSON.stringify(stepText(s))}, cycle)`, `        ${call}`);
  });
  // inside the with block: the cycle ends here; leaving the block then takes the arm back to where it started
  lines.push("    print(\"JOB 끝\", flush=True)", "");
  return lines.join("\n");
}

// ---- missions -------------------------------------------------------------------------------------------------------
// tour: touch three balls; pick: move the cube onto the pad; speed: pick, ranked by cycle time; free: the team's own
export const MISSIONS = {
  tour: { name: "M1 · 3점 순회", short: "3점 순회", goal: "공 세 개를 차례로 손끝으로 터치하고 돌아오기", targets: [[24, 10, 14], [26, -9, 20], [17, 2, 30]] },
  pick: { name: "M2 · 픽앤플레이스", short: "픽앤플레이스", goal: "주황 큐브를 집어 파란 패드 위에 내려놓기", targets: [] },
  speed: { name: "M3 · 사이클 타임 챌린지", short: "사이클 타임", goal: "픽앤플레이스를 안전하게, 가장 짧은 시간에", targets: [] },
  free: { name: "M4 · 우리 팀 공정 (캡스톤)", short: "자유 공정", goal: "팀이 정한 공정을 설계하고 시연하기 (선생님이 판정)", targets: [] },
};
export const TOUCH_CM = 2.2;
