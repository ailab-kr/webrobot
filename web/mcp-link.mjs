// The page's end of the WebRobot MCP link (tools/webrobot-mcp.mjs): an MCP client such as Claude Code drives this
// page through a WebSocket to 127.0.0.1. Off unless the address carries "#mcp=PORT:TOKEN" (the MCP server's `link`
// tool gives it). While on, a badge shows it (with a button to cut it), and before a program runs on a real arm the
// person at the page is asked (allow / deny, or allow everything until the link ends).
import { toDeg } from "./runtime.mjs";
import { SO101_JOINTS } from "../src/so101-sim.mjs";

const KEY = "webrobot.mcp";

/** app: { rt, ws, term, getView, showBanner, openFile, runFile(path, {approved}), boot(source), refresh() } */
export function startMcpLink(app) {
  const m = location.hash.match(/mcp=(\d{2,5}):([0-9a-f]{16,64})/) || (sessionStorage.getItem(KEY) || "").match(/^(\d+):(\w+)$/);
  if (!m) return null;
  const [, port, token] = m;
  sessionStorage.setItem(KEY, `${port}:${token}`);
  const { rt, ws } = app;
  let sock = null, cut = false, allowAll = false, retry = 1000;

  // ---- badge and the "allow?" bar --------------------------------------------------------------------------------
  const css = document.createElement("style");
  css.textContent = `
    #mcpBadge{position:fixed;right:12px;bottom:34px;z-index:50;display:flex;gap:8px;align-items:center;padding:6px 10px;border-radius:8px;
      background:#161b22;border:1px solid #30363d;color:#c9d1d9;font:12px system-ui;box-shadow:0 2px 8px #0008}
    #mcpBadge.on{border-color:#a371f7} #mcpBadge button{font:12px system-ui;background:#21262d;color:#c9d1d9;border:1px solid #30363d;border-radius:6px;padding:2px 8px;cursor:pointer}
    #mcpAsk{position:fixed;left:50%;top:16px;transform:translateX(-50%);z-index:60;max-width:640px;padding:14px 16px;border-radius:10px;
      background:#1c1230;border:2px solid #a371f7;color:#e6edf3;font:14px system-ui;box-shadow:0 6px 24px #000a}
    #mcpAsk code{display:block;margin:8px 0;padding:6px 8px;background:#0d1117;border-radius:6px;white-space:pre-wrap;word-break:break-all;max-height:160px;overflow:auto}
    #mcpAsk .row{display:flex;gap:8px;align-items:center;margin-top:10px} #mcpAsk button{font:14px system-ui;padding:5px 14px;border-radius:6px;border:1px solid #30363d;cursor:pointer}
    #mcpAsk .ok{background:#238636;color:#fff} #mcpAsk .no{background:#21262d;color:#e6edf3} #mcpAsk label{margin-left:auto;font-size:12px;color:#8b949e}`;
  document.head.append(css);
  const badge = document.createElement("div");
  badge.id = "mcpBadge";
  document.body.append(badge);
  function show(text, on) {
    badge.className = on ? "on" : "";
    badge.innerHTML = `<span>${text}</span>${cut ? "" : '<button title="Claude Code와의 연결을 끊습니다">끊기</button>'}`;
    const b = badge.querySelector("button");
    if (b) b.onclick = () => {
      cut = true; sessionStorage.removeItem(KEY);
      history.replaceState(null, "", location.pathname + location.search);
      try { sock?.close(); } catch {}
      show("🤖 Claude 연결 끊음 (다시 연결하려면 Claude가 준 주소를 여세요)", false);
    };
  }

  let asking = Promise.resolve();
  /** Ask the person at the page; resolves true (allowed) or false. One question at a time; 120 s without an answer = no. */
  function ask(what, detail) {
    if (allowAll) return Promise.resolve(true);
    const q = asking.then(() => new Promise((resolve) => {
      if (allowAll) return resolve(true);
      const box = document.createElement("div");
      box.id = "mcpAsk";
      box.innerHTML = `<b>🤖 Claude가 실제 로봇팔에서 ${what}하려고 합니다.</b><code></code>팔 주변을 비우고, 괜찮으면 허용을 누르세요.` +
        `<div class="row"><button class="ok">허용</button><button class="no">거절</button><label><input type="checkbox"> 이 연결 동안 다시 묻지 않기</label></div>`;
      box.querySelector("code").textContent = detail;
      document.body.append(box);
      const end = (yes) => { clearTimeout(t); if (yes && box.querySelector("input").checked) allowAll = true; box.remove(); resolve(yes); };
      const t = setTimeout(() => end(false), 120_000);
      box.querySelector(".ok").onclick = () => end(true);
      box.querySelector(".no").onclick = () => end(false);
      box.querySelector(".ok").focus();
    }));
    asking = q.catch(() => {});
    return q;
  }
  const real = () => rt.source === "serial" || rt.source === "serial2";
  const needLinux = () => { if (!rt.vm) throw new Error("리눅스가 아직 켜지지 않았습니다: 먼저 boot 도구를 쓰거나 페이지의 시작 버튼을 누르세요."); };
  async function allowed(what, detail) {
    if (!real()) return;
    if (!(await ask(what, detail))) throw new Error("페이지의 사용자가 거절했거나 2분 동안 답하지 않았습니다.");
  }

  // ---- what a program prints, kept for the tool's answer -----------------------------------------------------
  let captured = null, runs = 0;
  app.onPrint = (text) => { if (captured != null && captured.length < 400_000) captured += text; };
  const tail = (s, n = 20_000) => (s.length > n ? `…(앞부분 ${s.length - n}자 생략)\n` + s.slice(-n) : s);
  /** Start a run (fn returns a promise) and wait up to `seconds`: its result and output, or "still running". */
  async function runAndWait(fn, seconds) {
    captured = "";
    const me = ++runs, t0 = performance.now();
    const done = fn().then((r) => ({ r }), (e) => ({ e }));
    const res = await Promise.race([done, new Promise((r) => setTimeout(() => r(null), seconds * 1000))]);
    const output = tail(captured);
    if (!res) {
      done.finally(() => { if (runs === me) captured = null; });
      return { running: true, seconds: Math.round((performance.now() - t0) / 1000), output, note: "아직 실행 중입니다. read_terminal로 이어서 보거나 stop으로 멈추세요." };
    }
    captured = null;
    if (res.e) throw res.e;
    return { ...res.r, seconds: +((performance.now() - t0) / 1000).toFixed(1), output };
  }

  function jointsNow() {
    const steps = rt.jointSteps();
    return SO101_JOINTS.map((n, k) => ({ joint: n, raw_steps: rt.joints.get(k + 1).pos, view_deg: +toDeg(steps[k]).toFixed(1) }));
  }

  // ---- the tools -----------------------------------------------------------------------------------------------
  const tools = {
    async status() {
      return {
        version: (await import("./runtime.mjs")).VERSION, page: location.pathname, device: rt.source ?? "(아직 시작 안 함)",
        linux: !!rt.vm, booting: !!rt.booting && !rt.vm, running: rt.busy, leader: !!rt.leader, le_robot: rt.hasLeRobot,
        open_file: ws.active, calibration: rt.cal ?? null, joints: jointsNow(),
        note: real() ? "실제 팔: 관절 값은 프로그램(또는 read_joints)이 마지막으로 읽은 값입니다." : undefined,
      };
    },
    async boot({ source }) {
      if (rt.vm) return { ok: true, note: `이미 켜져 있습니다 (장치: ${rt.source}).` };
      const ok = await app.boot(source);
      return { ok, device: rt.source ?? null, last_lines: tail(app.term.textContent, 1500) };
    },
    async run_file({ path, wait_seconds }) {
      needLinux();
      if (!ws.exists(path)) throw new Error(`${path} 가 없습니다. list_files로 확인하세요.`);
      if (rt.busy) throw new Error("다른 프로그램이 실행 중입니다. 끝나기를 기다리거나 stop을 쓰세요.");
      await allowed("프로그램을 실행", path);
      return runAndWait(() => app.runFile(path, { approved: true }), wait_seconds);
    },
    async run_command({ command, wait_seconds }) {
      needLinux();
      if (rt.busy) throw new Error("다른 프로그램이 실행 중입니다. 끝나기를 기다리거나 stop을 쓰세요.");
      await allowed("명령을 실행", command);
      return runAndWait(async () => {
        const end = await rt.runExclusive(`${ws.syncScript()} && cd ~/ws && ${command}`, { label: `${command}   (Claude)` });
        ws.markSynced();
        const code = end?.type === "exit" ? end.code : null;
        return { ok: code === 0, code, stopped: rt.stopped };
      }, wait_seconds);
    },
    async shell({ command }) {
      needLinux();
      await allowed("명령을 실행", command);
      const r = await Promise.race([rt.shell(command), new Promise((_, no) => setTimeout(() => no(new Error("120초가 지나도 끝나지 않았습니다.")), 120_000))]);
      return { code: r.code, out: tail(r.out), err: tail(r.err, 5000) };
    },
    async stop() { const was = rt.busy; rt.stop(); return { stopped: was, note: was ? "멈추라고 보냈습니다 (Ctrl+C)." : "실행 중인 프로그램이 없습니다." }; },
    async read_terminal({ chars }) { return tail(app.term.textContent, Math.min(100_000, Math.max(200, Number(chars) || 4000))); },
    async read_joints() {
      needLinux();
      if (rt.busy) return { from: "실행 중인 프로그램이 마지막으로 읽은 값", joints: jointsNow() };
      // a fixed script that only reads (Arm() does not turn the torque on); the bridge's tap updates the 3D view
      const py = "import json; from so101 import Arm; a = Arm(); s = a.read_steps(); " +
        "print('@@json ' + json.dumps({'steps': s, 'deg': {k: round(a.deg(k, v), 1) for k, v in s.items()}}))";
      rt.busy = true;
      try {
        const r = await rt.shell(`cd /tmp && PYTHONPATH=$HOME/ws/lessons:/work/lessons WEBROBOT_REAL=${real() ? 1 : 0} python3 -c "${py}"`);
        const cal = r.out.match(/^@@view cal (\{.*\})$/m);
        if (cal) try { rt.cal = JSON.parse(cal[1]); } catch {}
        const j = r.out.match(/^@@json (.*)$/m);
        if (!j) throw new Error(`읽지 못했습니다: ${(r.err || r.out).trim().slice(-600)}`);
        const { steps, deg } = JSON.parse(j[1]);
        await new Promise((res) => setTimeout(res, 100));
        return { calibrated: !!rt.cal, joints: jointsNow().map((x) => ({ ...x, raw_steps: steps[x.joint], deg: deg[x.joint] })),
          note: "deg = 보정값으로 계산한 각도 (보정이 없으면 2048 = 0°), view_deg = 3D 화면이 그리는 각도" };
      } finally { rt.busy = false; }
    },
    async screenshot({ view: name }) {
      const view = app.getView();
      if (!view?.snapshot) throw new Error("3D 화면이 없습니다 (WebGL을 쓸 수 없는 브라우저일 수 있어요).");
      if (name) { view.setView(name); await new Promise((r) => setTimeout(r, 100)); }
      const url = view.snapshot();
      return { image: url.slice(url.indexOf(",") + 1), text: `3D 화면 · 장치 ${rt.source ?? "-"} · 관절(°) ${jointsNow().map((x) => `${x.joint} ${x.view_deg}`).join(", ")}` };
    },
    async list_files() { return { lessons: ws.lessons(), mine: ws.myFiles(), open: ws.active }; },
    async read_file({ path }) { if (!ws.exists(path)) throw new Error(`${path} 가 없습니다.`); return ws.read(path); },
    async write_file({ path, content }) {
      const mm = String(path).match(/^(my|lessons)\/(.+)$/);
      if (!mm) throw new Error("경로는 my/<이름> 또는 lessons/<파일> 이어야 합니다.");
      if (mm[1] === "lessons" && !ws.exists(path)) throw new Error(`${path} 레슨이 없습니다. 새 파일은 my/ 에 만드세요.`);
      if (mm[1] === "my" && !ws.exists(path)) { const err = ws.checkName(mm[2]); if (err) throw new Error(err); ws.create(mm[2], String(content)); }
      else ws.write(path, String(content));
      app.openFile(path, { reload: true });
      return { ok: true, path, chars: String(content).length };
    },
    async open_file({ path }) { if (!ws.exists(path)) throw new Error(`${path} 가 없습니다.`); app.openFile(path); return { ok: true }; },
  };

  // ---- the connection: retried while the page is open, until cut ---------------------------------------------
  function connect() {
    if (cut) return;
    show("🤖 Claude Code 연결 기다리는 중…", false);
    try { sock = new WebSocket(`ws://127.0.0.1:${port}/?token=${token}`); }
    catch { return setTimeout(connect, retry); }
    sock.onopen = () => { retry = 1000; show("🤖 Claude Code 연결됨 · Claude가 이 페이지를 다룰 수 있어요", true); };
    sock.onmessage = async (e) => {
      let msg; try { msg = JSON.parse(e.data); } catch { return; }
      const fn = tools[msg.method];
      let reply;
      try {
        if (!fn) throw new Error(`이 페이지가 모르는 도구: ${msg.method}`);
        reply = { id: msg.id, result: (await fn(msg.params || {})) ?? null };
      } catch (err) { reply = { id: msg.id, error: String(err?.message || err) }; }
      try { sock.send(JSON.stringify(reply)); } catch {}
    };
    // Chrome asks once before a site reaches this computer (127.0.0.1): "local network access" must be allowed
    sock.onclose = () => { if (!cut) { show("🤖 Claude Code 연결 기다리는 중… Claude Code가 켜져 있는지, 크롬이 '로컬 네트워크 접근'을 물었다면 허용했는지 확인하세요", false); setTimeout(connect, retry); retry = Math.min(10_000, retry * 2); } };
  }
  connect();
  return { tools };
}
