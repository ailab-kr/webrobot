// The JOB editor, the jog panel and the 3D twin's runner, shared by the team workbench (team.html) and the robot
// station (station.html). The program itself (points, steps, checks, codes) is web/job.mjs.
import * as J from "./job.mjs";

export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const f1 = (v) => (Math.round(v * 10) / 10).toFixed(1);
export const tipText = (q) => { const t = J.fk(q); return `x ${f1(t.x)} · y ${f1(t.y)} · z ${f1(t.z)} cm`; };
const PITCH_KO = (p) => (p > 165 ? "아래" : p > 115 ? "비스듬히" : p > 65 ? "앞" : "위");
const PITCH_ARROW = (p) => (p > 165 ? "↓" : p > 115 ? "↘" : p > 65 ? "→" : "↑");

// ---- the editor: points (taught poses) and the program's lines --------------------------------------------------------
/**
 * getPose(): the pose "📍 저장" saves (the jog's, or the real arm's while teaching); onChange(program, check);
 * onPreview(q): show a point in the 3D twin. Returns { get(), set(program), highlight(k), result }.
 */
export function createEditor(root, { getPose, onChange = () => {}, onPreview = () => {} }) {
  let prog = J.emptyProgram(), sel = -1, result = null;
  root.classList.add("editor");
  root.innerHTML = `
    <section class="ed-sec">
      <header><b>① 포인트</b><span class="dim">로봇에게 가르친 자세</span><span class="sp"></span>
        <button class="btn sm accent" data-a="teach" title="지금 3D(또는 실물 팔)의 자세를 새 포인트로">📍 현재 자세 저장</button></header>
      <div class="pts"></div>
    </section>
    <section class="ed-sec">
      <header><b>② 프로그램</b><span class="dim">위에서부터 차례로 실행</span><span class="sp"></span>
        <label class="cyc">반복 <input type="number" min="1" max="${J.MAX.cycles}" value="1" data-a="cycles"> 회</label></header>
      <ol class="steps"></ol>
      <div class="adds">
        <button class="btn sm" data-add="MOVJ" title="${J.OPS.MOVJ.help}">+ MOVJ <small>관절 이동</small></button>
        <button class="btn sm" data-add="MOVL" title="${J.OPS.MOVL.help}">+ MOVL <small>직선 이동</small></button>
        <button class="btn sm" data-add="OPEN">+ 집게 열기</button>
        <button class="btn sm" data-add="CLOSE">+ 집게 닫기</button>
        <button class="btn sm" data-add="WAIT">+ 대기</button>
      </div>
    </section>
    <section class="ed-sec check" aria-live="polite"></section>`;
  const $ = (s) => root.querySelector(s);

  function changed(render = true) {
    result = J.check(prog);
    if (render) draw();
    else drawCheck();
    onChange(prog, result);
  }
  function draw() {
    const used = new Set(prog.steps.map((s) => s.p));
    $(".pts").innerHTML = prog.points.length ? prog.points.map((p, i) => {
      const t = J.fk(p.q);
      return `<div class="pt" data-i="${i}">
        <input class="pname" value="${esc(p.name)}" maxlength="12" aria-label="포인트 이름" data-a="rename">
        <span class="where" title="${p.q.slice(0, 5).map((v, k) => `${J.JOINT_KO[k]} ${f1(v)}°`).join("\n")}\n집게 방향: ${PITCH_KO(t.pitch)}">x ${f1(t.x)} y ${f1(t.y)} z ${f1(t.z)} <b>${PITCH_ARROW(t.pitch)}</b></span>
        <button class="ico" data-a="show" title="3D에서 이 자세 보기">👁</button>
        <button class="ico" data-a="over" title="현재 자세로 덮어쓰기">↻</button>
        <button class="ico" data-a="delp" title="${used.has(p.name) ? "프로그램에서 쓰는 포인트예요" : "삭제"}">✕</button>
      </div>`;
    }).join("") : `<p class="empty">아직 포인트가 없어요. 3D 로봇을 조그로 움직여 자세를 잡고 <b>📍 현재 자세 저장</b>을 누르세요.</p>`;
    const names = prog.points.map((p) => p.name);
    $(".steps").innerHTML = prog.steps.map((s, k) => `<li class="st${k === sel ? " sel" : ""}" data-k="${k}">
        <span class="no">${k + 1}</span>
        <span class="op op-${s.op}">${s.op}</span>
        ${s.op === "MOVJ" || s.op === "MOVL"
          ? `<select data-a="point" aria-label="포인트">${(names.includes(s.p) ? names : [s.p, ...names]).map((n) => `<option${n === s.p ? " selected" : ""}>${esc(n || "?")}</option>`).join("")}</select>`
          : s.op === "GRIP" ? `<button class="btn sm grip" data-a="grip">${s.close ? "🤏 닫기" : "🖐 열기"}</button>` : `<span class="dim">잠시 멈춤</span>`}
        <label class="t"><input type="number" min="0.1" max="10" step="0.1" value="${s.t}" data-a="time" aria-label="시간(초)">초</label>
        <span class="tools"><button class="ico" data-a="up" title="위로">↑</button><button class="ico" data-a="down" title="아래로">↓</button><button class="ico" data-a="del" title="삭제">✕</button></span>
      </li>`).join("") || `<li class="empty">줄이 없어요. 아래 버튼으로 추가하세요. 보통 <b>집게 열기 → MOVJ → MOVL → 집게 닫기</b> 순서로 시작해요.</li>`;
    $('[data-a="cycles"]').value = prog.cycles;
    drawCheck();
  }
  function drawCheck() {
    const r = result;
    const bad = new Set(r.errors.map((e) => e.k).filter((k) => k != null));
    root.querySelectorAll(".st").forEach((li) => li.classList.toggle("bad", bad.has(+li.dataset.k)));
    $(".check").innerHTML = r.errors.length
      ? `<div class="ck bad"><b>⛔ 안전 검사: 고칠 곳 ${r.errors.length}개</b><ul>${r.errors.map((e) => `<li>${esc(e.msg)}</li>`).join("")}</ul></div>`
      : `<div class="ck ok"><b>✅ 안전 검사 통과</b> · 한 번 ${r.total.toFixed(1)}초 <span class="dim">(실물은 약 ${r.realTotal.toFixed(0)}초)</span>
          ${r.warnings.length ? `<ul class="warn">${r.warnings.map((e) => `<li>⚠️ ${esc(e.msg)}</li>`).join("")}</ul>` : ""}</div>`;
  }
  const pose = () => getPose().map((v, i) => Math.round(J.clampJoint(i, v) * 10) / 10);

  root.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) { const li = e.target.closest(".st"); if (li && !e.target.closest("input,select")) { sel = +li.dataset.k; draw(); } return; }
    const a = b.dataset.a, add = b.dataset.add;
    const i = +b.closest(".pt")?.dataset.i, k = +b.closest(".st")?.dataset.k;
    if (a === "teach") {
      if (prog.points.length >= J.MAX.points) return alert(`포인트는 ${J.MAX.points}개까지예요`);
      prog.points.push({ name: J.nextPointName(prog), q: pose() });
    } else if (a === "show") return onPreview(prog.points[i].q.slice());
    else if (a === "over") prog.points[i].q = pose();
    else if (a === "delp") {
      const p = prog.points[i];
      if (prog.steps.some((s) => s.p === p.name) && !confirm(`${p.name}을(를) 쓰는 줄이 있어요. 그래도 지울까요?`)) return;
      prog.points.splice(i, 1);
    } else if (a === "grip") prog.steps[k].close = !prog.steps[k].close;
    else if (a === "up" && k > 0) { [prog.steps[k - 1], prog.steps[k]] = [prog.steps[k], prog.steps[k - 1]]; sel = k - 1; }
    else if (a === "down" && k < prog.steps.length - 1) { [prog.steps[k + 1], prog.steps[k]] = [prog.steps[k], prog.steps[k + 1]]; sel = k + 1; }
    else if (a === "del") { prog.steps.splice(k, 1); sel = Math.min(sel, prog.steps.length - 1); }
    else if (add) {
      if (prog.steps.length >= J.MAX.steps) return alert(`줄은 ${J.MAX.steps}개까지예요`);
      const last = prog.points.at(-1)?.name ?? "";
      const st = add === "MOVJ" || add === "MOVL" ? { op: add, p: last, t: J.OPS[add].t }
        : add === "WAIT" ? { op: "WAIT", t: J.OPS.WAIT.t } : { op: "GRIP", close: add === "CLOSE", t: J.OPS.GRIP.t };
      const at = sel >= 0 ? sel + 1 : prog.steps.length;
      prog.steps.splice(at, 0, st); sel = at;
    } else return;
    changed();
  });
  root.addEventListener("change", (e) => {
    const a = e.target.dataset.a, k = +e.target.closest(".st")?.dataset.k, i = +e.target.closest(".pt")?.dataset.i;
    if (a === "point") prog.steps[k].p = e.target.value;
    else if (a === "time") prog.steps[k].t = Math.max(0.1, Math.min(10, Math.round(Number(e.target.value) * 10) / 10 || J.OPS[prog.steps[k].op].t));
    else if (a === "cycles") prog.cycles = Math.max(1, Math.min(J.MAX.cycles, Math.round(Number(e.target.value)) || 1));
    else if (a === "rename") {
      const old = prog.points[i].name, name = e.target.value.trim();
      if (!/^[A-Za-z가-힣][A-Za-z0-9가-힣_]{0,11}$/.test(name) || prog.points.some((p, j) => j !== i && p.name === name)) { alert("이름: 글자로 시작, 12자까지, 다른 포인트와 겹치지 않게"); e.target.value = old; return; }
      prog.points[i].name = name;
      for (const s of prog.steps) if (s.p === old) s.p = name;
    } else return;
    changed();
  });

  const api = {
    get: () => prog,
    set(p) { prog = J.sanitize(p); sel = -1; changed(); },
    /** Mark the running line (k), or none (-1). */
    highlight(k) { root.querySelectorAll(".st").forEach((li) => li.classList.toggle("run", +li.dataset.k === k)); },
    get result() { return result; },
    addPoint(q) { prog.points.push({ name: J.nextPointName(prog), q: q.map((v, i) => Math.round(J.clampJoint(i, v) * 10) / 10) }); changed(); },
  };
  changed();
  return api;
}

// ---- the jog: move the 3D twin by joint, or by the tip's coordinates (like a teach pendant) -------------------------------
/** get(): the pose shown; set(q): show a new pose. Returns { refresh() }. */
export function createJog(root, { get, set }) {
  let mode = "joint", stepCm = 1;
  root.classList.add("jog");
  root.innerHTML = `
    <div class="jog-tabs" role="tablist">
      <button class="on" data-mode="joint" role="tab">관절 조그</button>
      <button data-mode="xyz" role="tab">좌표 조그</button>
      <span class="sp"></span><span class="tip mono"></span>
    </div>
    <div class="jog-joint">${J.JOINT_KO.slice(0, 5).map((n, i) => `
      <label class="sl"><span>${n}</span><input type="range" min="${J.LIMITS[i][0]}" max="${J.LIMITS[i][1]}" step="1" data-j="${i}"><output class="mono"></output></label>`).join("")}
    </div>
    <div class="jog-xyz" hidden>
      <div class="pad">
        ${[["x", 1, "X+ 앞"], ["x", -1, "X− 뒤"], ["y", 1, "Y+ 왼쪽"], ["y", -1, "Y− 오른쪽"], ["z", 1, "Z+ 위"], ["z", -1, "Z− 아래"]]
          .map(([ax, s, t]) => `<button class="btn sm" data-ax="${ax}" data-s="${s}">${t}</button>`).join("")}
      </div>
      <div class="row">
        <label>한 번에 <select data-a="step"><option>0.5</option><option selected>1</option><option>2</option><option>5</option></select> cm</label>
        <label>집게 방향 <select data-a="pitch"><option value="90">앞</option><option value="135">비스듬히</option><option value="180" selected>아래</option></select></label>
      </div>
      <div class="row goto">
        <label>x<input type="number" step="0.5" data-c="x"></label><label>y<input type="number" step="0.5" data-c="y"></label><label>z<input type="number" step="0.5" data-c="z"></label>
        <button class="btn sm" data-a="goto">좌표로 이동</button>
      </div>
      <p class="msg dim"></p>
    </div>
    <div class="row gripper">
      <label class="sl"><span>집게</span><input type="range" min="0" max="45" step="1" data-j="5"><output class="mono"></output></label>
      <button class="btn sm" data-g="40">🖐 열기</button><button class="btn sm" data-g="0">🤏 닫기</button>
    </div>`;
  const $ = (s) => root.querySelector(s);
  const say = (t) => { $(".msg").textContent = t; };
  function refresh() {
    const q = get();
    root.querySelectorAll("input[type=range]").forEach((r) => { const j = +r.dataset.j; r.value = q[j]; r.nextElementSibling.textContent = `${Math.round(q[j])}°`; });
    const t = J.fk(q);
    $(".tip").textContent = `손끝 x ${f1(t.x)} y ${f1(t.y)} z ${f1(t.z)}`;
    if (document.activeElement?.dataset?.c == null) for (const c of ["x", "y", "z"]) $(`[data-c="${c}"]`).value = f1(t[c]);
  }
  function moveTip(x, y, z) {
    const q = get(), pitch = Number($('[data-a="pitch"]').value);
    const four = J.ik(x, y, z, pitch);
    if (!four) return say(`(${f1(x)}, ${f1(y)}, ${f1(z)})는 팔이 닿지 않아요. 집게 방향을 바꾸거나 더 가까이.`);
    const next = [...four, q[4], q[5]];
    const out = next.findIndex((v, i) => v < J.LIMITS[i][0] || v > J.LIMITS[i][1]);
    if (out >= 0) return say(`${J.JOINT_KO[out]}가 범위를 넘어요 (${Math.round(next[out])}°).`);
    if (z < 0.3) return say("책상 아래로는 갈 수 없어요.");
    say(""); set(next); refresh();
  }
  root.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.mode) {
      mode = b.dataset.mode;
      root.querySelectorAll("[data-mode]").forEach((x) => x.classList.toggle("on", x === b));
      $(".jog-joint").hidden = mode !== "joint"; $(".jog-xyz").hidden = mode !== "xyz";
    } else if (b.dataset.ax) {
      const t = J.fk(get()), d = stepCm * +b.dataset.s;
      moveTip(t.x + (b.dataset.ax === "x" ? d : 0), t.y + (b.dataset.ax === "y" ? d : 0), t.z + (b.dataset.ax === "z" ? d : 0));
    } else if (b.dataset.a === "goto") moveTip(...["x", "y", "z"].map((c) => Number($(`[data-c="${c}"]`).value)));
    else if (b.dataset.g != null) { const q = get(); q[5] = +b.dataset.g; set(q); refresh(); }
  });
  root.addEventListener("input", (e) => {
    if (e.target.type === "range") { const q = get(); q[+e.target.dataset.j] = Number(e.target.value); set(q); refresh(); }
  });
  root.addEventListener("change", (e) => {
    if (e.target.dataset.a === "step") stepCm = Number(e.target.value);
    if (e.target.dataset.a === "pitch") { const t = J.fk(get()); moveTip(t.x, t.y, t.z); }
  });
  refresh();
  return { refresh };
}

// ---- the 3D twin runs a program, and judges the mission ---------------------------------------------------------------------
/** onStep(k, cycle) as lines start; run() resolves { ok (true/false/null: the teacher judges), msg, seconds }. */
export function createSimRunner(view, { onStep = () => {}, onPose = () => {} } = {}) {
  let stopper = null;
  const setMission = (m) => {
    view.resetScene(); view.clearTrail();
    view.setTargets(J.MISSIONS[m]?.targets ?? []);
    if (m === "tour") view.markTarget(0, "next");
  };
  async function run(program, { mission = program.mission, rate = 1, start = J.HOME } = {}) {
    stopper?.();
    setMission(mission);
    const c = J.compile(program, start);
    if (c.errors.length) return { ok: false, msg: c.errors[0].msg, seconds: 0 };
    const targets = J.MISSIONS[mission]?.targets ?? [], hit = targets.map(() => false);
    view.setJoints(start); onPose(start);
    await new Promise((r) => setTimeout(r, 250));
    let stopped = false, lastK = -2;
    await new Promise((resolve) => {
      const t0 = performance.now();
      stopper = () => { stopped = true; resolve(); };
      const tick = (now) => {
        if (stopped) return;
        const t = ((now - t0) / 1000) * rate;
        const { q, seg } = J.poseAt(c, Math.min(t, c.total));
        view.setJoints(q); onPose(q);
        if (seg && (seg.k !== lastK || t >= c.total)) { lastK = seg.k; onStep(t >= c.total ? -1 : seg.k, seg.cycle); }
        if (targets.length) {
          const tip = J.fk(q);
          targets.forEach((p, i) => {
            if (!hit[i] && Math.hypot(tip.x - p[0], tip.y - p[1], tip.z - p[2]) < J.TOUCH_CM) {
              hit[i] = true; view.markTarget(i, "hit");
              const nx = hit.indexOf(false); if (nx >= 0) view.markTarget(nx, "next");
            }
          });
        }
        if (t < c.total + 0.9) requestAnimationFrame(tick); else { onStep(-1, 0); resolve(); }
      };
      requestAnimationFrame(tick);
    });
    stopper = null;
    if (stopped) return { ok: false, msg: "멈췄어요", seconds: 0, stopped: true };
    const cube = view.state.cube;
    if (mission === "tour") {
      const n = hit.filter(Boolean).length;
      hit.forEach((h, i) => { if (!h) view.markTarget(i, "miss"); });
      return { ok: n === targets.length, msg: n === targets.length ? `공 ${n}개 모두 터치!` : `공 ${n}/${targets.length}개 터치`, seconds: c.total };
    }
    if (mission === "pick" || mission === "speed") {
      const ok = !!cube.onTarget && !cube.held;
      return { ok, msg: ok ? "큐브가 패드 위에 놓였어요!" : cube.held ? "큐브를 든 채로 끝났어요" : "큐브가 패드에 놓이지 않았어요", seconds: c.total };
    }
    return { ok: null, msg: "자유 공정: 선생님이 판정해요", seconds: c.total };
  }
  return { run, stop: () => stopper?.(), setMission };
}
