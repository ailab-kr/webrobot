// The engine both pages share (app.html, the full IDE, and kids.html, the student edition): connect the SO-101
// (Web Serial, or the simulator), boot Debian in unkernel, bridge the arm to /dev/ttyACM0, run programs in the guest
// one at a time, follow the joints, and apply the "@@view" lines a lesson prints to the 3D view.
// It has no DOM of its own: the page passes hooks for what to show.
import { createKernel, wispBackend, DEFAULT_WISP_SERVERS } from "../unkernel/web.mjs";
import { SimSerialPort, SO101_JOINTS } from "../src/so101-sim.mjs";
import { startSerialBridge, GUEST_SETUP } from "../src/bridge.mjs";
import { FrameParser, INST, STS } from "../src/feetech.mjs";
import { FeetechBus } from "../src/bus-client.mjs";
import { guestWriteScripts } from "./guest-files.mjs";

// Printed at every start, so a screenshot tells which version ran (a browser may keep an older copy for a while).
export const VERSION = "v2026.12.03-d";
import { LESSON_FILES } from "./workspace.mjs";

// Paths relative to this module, so the pages work from any directory (a dev server, GitHub Pages, a USB stick).
const here = (p) => new URL(p, import.meta.url).href;
const GUEST_FILES = ["so101_check.py", "wave.py", "lerobot_bus.py"];
// The prebuilt image has Python, pyserial, socat, the Feetech SDK and LeRobot's motor modules installed: no
// network, no first-run install. Without it the page falls back to plain Debian and installs over the network.
const IMAGE = here("../distros/webrobot.erofs"), FALLBACK = here("../distros/debian.erofs");

export const stripAnsi = (s) => s.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, "").replace(/\r(?!\n)/g, "");
// a Python traceback line in one of the student's files: File "/home/user/ws/my/x.py", line 12
export const TRACE = /File "(?:[^"]*\/)?ws\/((?:lessons|my)\/[^"]+)", line (\d+)/;
export const toDeg = (steps) => ((steps - 2048) / 4096) * 360;
export const BOOT_STEPS = [
  ["robot", "로봇 연결"],
  ["boot", "Linux 부팅"],
  ["apt-update", "패키지 목록 받기"],
  ["apt-install", "Python · socat 설치"],
  ["pip", "Feetech SDK 설치"],
  ["bridge", "/dev/ttyACM0 연결"],
];

/**
 * so101.view() prints "@@view clear | reset | trail rainbow|fade|off | cloud VOX X0 Y0 Z0 BASE64 | cloud off |
 * targets x,y,z;x,y,z | target K idle|next|hit|miss | banner TITLE|BIG|SMALL". Applies one to the 3D view (and the
 * banner); returns true when the line was one, so the page keeps it out of the output.
 */
export function applyViewLine(line, view, showBanner) {
  const v = line.match(/^@@view (\w+)(?: (.*))?/);
  if (!v) return false;
  const arg = (v[2] || "").trim();
  if (v[1] === "clear") view?.clearTrail();
  else if (v[1] === "reset") view?.resetScene();
  else if (v[1] === "trail") view?.setTrailMode(arg);
  else if (v[1] === "targets") view?.setTargets(arg ? arg.split(";").map((p) => p.split(",").map(Number)) : []);
  else if (v[1] === "target") { const [k, state] = arg.split(" "); view?.markTarget(+k, state); }
  else if (v[1] === "banner") showBanner?.(arg);
  else if (v[1] === "cloud") {
    const [vox, x0, y0, z0, data] = arg.split(" ");
    if (!data) view?.clearCloud();
    else view?.setCloud({ vox: +vox, origin: [+x0, +y0, +z0], voxels: Uint8Array.from(atob(data), (c) => c.charCodeAt(0)) });
  }
  return true;
}

const NOOP_PROGRESS = { begin() {}, start() {}, finish() {}, skip() {}, prebuilt() {}, activity() {}, end() {} };

/**
 * hooks: print(text, color) for program output; say(message) for the page's own notes; state(text, kind) for the
 * status ("", "warn", "ok", "bad"); progress {begin, start(id), finish, skip(id, note), prebuilt(yes), activity(line),
 * end(ok, installed)} for the boot steps; busy(yes) when a program starts and ends; connected() once the device is
 * open; stats(text) for the bridge counters.
 */
export function createRuntime(hooks = {}) {
  const H = { print() {}, say() {}, state() {}, busy() {}, connected() {}, stats() {}, ...hooks, progress: { ...NOOP_PROGRESS, ...hooks.progress } };
  const params = new URLSearchParams(location.search);

  // the arm model fed from the traffic tap: with a real arm, the positions the guest's program read
  const joints = new Map(SO101_JOINTS.map((n, k) => [k + 1, { name: n, pos: 2048 }]));
  const toDev = new FrameParser(), toGuest = new FrameParser();
  let pendingRead = null;   // { addr, len } of the last read the guest asked for
  // positions are sign and magnitude (bit 15 = minus): a motor with a Homing_Offset reads below 0 past its origin
  const signed = (lo, hi) => { const v = lo | (hi << 8); return v & 0x8000 ? -(v & 0x7fff) : v; };
  let lastRead = 0;
  function tap(dir, bytes) {
    if (dir === "toDevice") {
      for (const f of toDev.feed(bytes)) {
        if (f.code === INST.SYNC_READ || f.code === INST.READ) pendingRead = { addr: f.params[0], len: f.params[1] };
        // a program streaming goals (move_to, play) and reading nothing: show the goals, so the view moves with it
        else if (f.code === INST.SYNC_WRITE && f.params[0] === STS.Goal_Position[0] && f.params[1] === 2 && performance.now() - lastRead > 300) {
          for (let k = 2; k + 2 < f.params.length; k += 3) if (joints.has(f.params[k])) joints.get(f.params[k]).pos = signed(f.params[k + 1], f.params[k + 2]);
        }
      }
    } else {
      for (const f of toGuest.feed(bytes)) {
        if (pendingRead?.addr === STS.Present_Position[0] && f.params.length === 2 && joints.has(f.id)) {
          joints.get(f.id).pos = signed(f.params[0], f.params[1]);
          lastRead = performance.now();
        }
      }
    }
  }

  const rt = {
    vm: null, bridge: null, leader: null, port: null, source: null, hasLeRobot: false,
    running: null, busy: false, stopped: false, lastRunSeconds: 0, booting: null,
    joints,
    /** The simulator's servo with this id (1..6), when the simulator is the device. */
    simServo: (id) => rt.port?.servos?.get(id),
    /** Steps of the six joints: the simulator's servos, or what the guest last read from a real arm. */
    // (a calibrated real arm: its steps mapped to the simulator's convention, so 3D and sliders show true angles)
    jointSteps() {
      return [...joints].map(([id, j], k) => {
        const sv = rt.simServo(id);
        if (sv) return Math.round(sv.pos);
        const c = rt.cal?.[SO101_JOINTS[k]];
        return c ? Math.round(2048 + c.sign * (j.pos - c.zero)) : j.pos;
      });
    },
    /** Can the user move joint id by hand (the simulator with that servo's torque off)? */
    handFree(id) { const sv = rt.simServo(id); return !!sv && !sv.mem[STS.Torque_Enable[0]]; },
    /** Move a simulated joint by hand (torque off only). */
    moveByHand(id, steps) {
      const sv = rt.simServo(id);
      if (!sv || sv.mem[STS.Torque_Enable[0]]) return;
      sv.pos = steps; sv.put("Present_Position", steps); sv.put("Goal_Position", steps);
    },

    /** Run a shell command in the guest, its output streamed to hooks.print. onLine(line) false: keep a line out. */
    async run(cmd, { user, label, onLine } = {}) {
      H.print(`$ ${label ?? cmd}\n`, "#8b949e");
      const p = rt.running = await rt.vm.spawn("sh", ["-c", cmd], { pty: false, ...(user ? { user } : {}) });
      const pump = async (s, color) => {
        const r = s.getReader(), d = new TextDecoder();
        let rest = "";
        for (;;) {
          const { value, done } = await r.read();
          if (done) break;
          const lines = (rest + d.decode(value, { stream: true })).split("\n"); rest = lines.pop();
          for (const line of lines) if (!onLine || onLine(stripAnsi(line)) !== false) H.print(line + "\n", color ?? (onLine ? "#6e7681" : undefined));
        }
        if (rest && (!onLine || onLine(stripAnsi(rest)) !== false)) H.print(rest + "\n", color ?? (onLine ? "#6e7681" : undefined));
      };
      await Promise.all([pump(p.stdout), pump(p.stderr, "#f0883e")]);
      return (p.ended ?? p.exited)?.catch?.(() => null) ?? null;
    },

    /** One program at a time: /dev/ttyACM0 is one serial line, and two programs on it read each other's replies. */
    async runExclusive(cmd, opts) {
      if (rt.busy) return null;
      rt.busy = true; rt.stopped = false;
      H.busy(true); H.state("실행 중", "warn");
      const t0 = performance.now();
      try { return await rt.run(cmd, opts); }
      catch (e) { H.print(`\n${e.stack || e}\n`, "#f85149"); return null; }
      finally {
        rt.running = null; rt.busy = false;
        rt.lastRunSeconds = (performance.now() - t0) / 1000;
        H.state("준비 완료", "ok"); H.busy(false);
      }
    },
    stop() { if (rt.running) { rt.stopped = true; try { rt.running.kill("SIGINT"); } catch {} } },

    /**
     * Run a workspace file (lessons/x.py or my/x.py) after copying the workspace into ~/ws. Lines for the 3D view go
     * to onView(line); the rest to the output. Returns { ok, code, stopped, errAt: {path, line} | null }.
     */
    async runFile(ws, p, { real = false, label, onView, onLine } = {}) {
      const [dir, name] = p.split("/");
      let errAt = null;
      // exec: python replaces the shell, so stop (SIGINT) reaches it and `with Arm()` still parks the arm
      const end = await rt.runExclusive(`${ws.syncScript()} && cd ~/ws/${dir} && exec env PYTHONPATH=$HOME/ws/lessons WEBROBOT_REAL=${real ? 1 : 0} python3 -u ${name}`, {
        label: label ?? `python3 ${p}`,
        onLine: (line) => {
          // a calibrated real arm tells its calibration once: the 3D view and the sliders then show its true angles
          const cal = line.match(/^@@view cal (\{.*\})$/);
          if (cal) { try { rt.cal = JSON.parse(cal[1]); } catch {} return false; }
          if (/^@@view /.test(line)) { onView?.(line); return false; }
          const m = line.match(TRACE); if (m && ws.exists(m[1])) errAt = { path: m[1], line: Number(m[2]) };
          return onLine ? onLine(line) : true;
        },
      });
      ws.markSynced();
      if (real) await rt.loadCal();                  // lesson 13 may have just written it
      const code = end?.type === "exit" ? end.code : null;
      return { ok: code === 0, code, stopped: rt.stopped, errAt };
    },

    /** The follower's calibration saved by lesson 13 (it lives on the guest's persistent disk), so the 3D view and
     *  the sliders show true angles from the start, not only after a program has run. Returns true when found. */
    async loadCal() {
      try {
        const f = JSON.parse((await rt.shell("cat ~/.webrobot/calibration.json 2>/dev/null")).out || "{}").follower;
        rt.cal = f || null;
        return !!f;
      } catch { return false; }
    },

    /** Connect the device and boot Linux once; later calls wait for the same boot. Resolves true when ready. */
    boot(src, opts) { return (rt.booting ??= doBoot(src, opts).finally(() => { if (!rt.vm) rt.booting = null; })); },
  };

  // "serial": an SO-101 (Feetech bus at 1 Mbps). "device": any USB serial device (Arduino, ESP32, a drone's flight
  // controller...) at the chosen speed: the bridge only carries bytes, so it is /dev/ttyACM0 in Linux all the same.
  // "serial2": two SO-101 arms, the follower first (/dev/ttyACM0) and the leader later (/dev/ttyACM1, connectLeader).
  // bufferSize: the browser's receive buffer. At 1 Mbps a busy page lets 4 KB overflow (a BufferOverrunError, the
  // reply lost); 64 KB rides out a long pause.
  // granted: started without a click (the MCP link): take a port this site was allowed before, as the chooser needs one
  async function openRobot(src, baud, granted) {
    if (src === "serial2") return openTwoArms();
    if (src === "serial" || src === "device") {
      if (!("serial" in navigator)) throw new Error("이 브라우저에는 Web Serial이 없습니다(Chrome·Edge 필요, HTTPS 또는 localhost 주소).");
      const known = granted ? (await navigator.serial.getPorts())[0] : null;
      if (granted && !known) throw new Error("이 브라우저가 아직 허용한 USB 포트가 없습니다: 처음 한 번은 페이지에서 직접 '시작하기'를 눌러 포트를 골라 주세요.");
      const p = known ?? await navigator.serial.requestPort();
      await openPort(p, src === "device" ? Number(baud) : 1_000_000);
      watchUsb();
      return p;
    }
    const p = new SimSerialPort({ latencyMs: 1 });
    await p.open();
    return p;
  }

  // Two arms at once. Chrome's port chooser picks one port at a time, but ports this site was allowed before
  // ("Paired") open without asking: so both open together, and the chooser appears only for what is missing (the
  // first time on a computer; pick one, then the other in a second chooser). Which is which is found from the
  // motors' supply voltage: the follower runs on its power adapter (7.4 or 12 V), the leader on USB's 5 V.
  async function openTwoArms() {
    if (!("serial" in navigator)) throw new Error("이 브라우저에는 Web Serial이 없습니다(Chrome·Edge 필요, HTTPS 또는 localhost 주소).");
    let ports = (await navigator.serial.getPorts()).slice(0, 2);
    if (ports.length < 2) {
      H.say(ports.length ? "허용된 포트가 하나뿐입니다. 나머지 팔의 포트를 고르세요." : "포트 선택 창에서 팔 하나를 고르세요 (다음 창에서 나머지 하나).");
      const p = await navigator.serial.requestPort();
      if (!ports.includes(p)) ports.push(p);
    }
    if (ports.length < 2) {
      try {
        H.say("이제 나머지 팔의 포트를 고르세요.");
        const p = await navigator.serial.requestPort();
        if (!ports.includes(p)) ports.push(p);
      } catch { /* no second click allowed here, or cancelled: the leader can come later from its button */ }
    }
    const opened = [];
    for (const p of ports) {                          // a port allowed before but not plugged in now fails to open
      try { await openPort(p, 1_000_000); opened.push(p); } catch (e) { H.say(`포트 하나를 열지 못했습니다 (${e.name}): 꽂혀 있는지 확인하세요.`); }
    }
    ports = opened;
    if (!ports.length) throw new Error("연결된 로봇 팔을 열지 못했습니다. USB를 확인하고 다시 시작하세요.");
    watchUsb();
    if (ports.length < 2) {
      H.say("팔 하나만 연결했습니다. 시작한 뒤 '🦾 리더 팔 연결'로 두 번째 팔을 연결하세요.");
      return ports[0];
    }
    const volts = [];
    for (const p of ports) volts.push(await supplyVolts(p));
    let [follower, leader] = ports;
    if (volts[1] > volts[0] + 0.8) [follower, leader] = [ports[1], ports[0]];
    const known = volts.every((v) => v > 0) && Math.abs(volts[0] - volts[1]) > 0.8;
    const vf = volts[ports.indexOf(follower)], vl = volts[ports.indexOf(leader)];
    H.say(known
      ? `두 팔 연결: 팔로워 = 전원 ${vf.toFixed(1)} V 쪽, 리더 = ${vl.toFixed(1)} V 쪽 (모터 전압으로 자동 구분).`
      : `두 팔을 열었지만 전압으로 구분하지 못했습니다 (${volts.map((v) => v ? `${v.toFixed(1)} V` : "응답 없음").join(", ")}). ` +
        "'로봇 진단'으로 확인하고, 반대면 '⇄ 리더·팔로워 바꾸기'를 누르세요.");
    rt.pendingLeader = leader;
    return follower;
  }

  // the highest Present_Voltage among motors 1..6 (volts), or 0 when nothing answers
  async function supplyVolts(port) {
    const bus = new FeetechBus(port, { timeoutMs: 60 });
    await bus.start();
    let best = 0;
    try {
      for (const id of [1, 2, 3, 4, 5, 6]) {
        const v = await bus.read(id, "Present_Voltage");
        if (v != null) best = Math.max(best, v / 10);
      }
    } finally {
      await bus.stop();
      await new Promise((res) => setTimeout(res, 30));
    }
    return best;
  }

  async function openPort(p, baudRate) {
    try { await p.open({ baudRate, bufferSize: 65536 }); }
    catch (e) {                                       // already open (a reconnect that raced): close and try once more
      if (e.name !== "InvalidStateError") throw e;
      try { await p.close(); } catch {}
      await p.open({ baudRate, bufferSize: 65536 });
    }
    p.baudRate = baudRate;
  }

  // USB unplugged (a loose cable, or the arm's motors pulling the power down) and plugged back: say so, and carry on
  // with the same Linux and the same /dev nodes once the device is back. Two identical adapters cannot be told
  // apart, so a returning port goes back to whichever arm is missing (the follower first).
  let watching = false;
  function watchUsb() {
    if (watching || !navigator.serial?.addEventListener) return;
    watching = true;
    const roles = () => [["팔로워", rt.bridge], ["리더", rt.leader]].filter(([, b]) => b);
    navigator.serial.addEventListener("disconnect", (e) => {
      for (const [name, b] of roles()) if (b.port === e.target) {
        b.lost = true;
        H.state(`${name} 팔 USB 끊김`, "bad");
        H.say(`${name} 팔의 USB 연결이 끊겼습니다. 케이블과 전원을 확인하고 다시 꽂으면 자동으로 이어집니다 (리눅스는 그대로).`);
      }
    });
    navigator.serial.addEventListener("connect", async (e) => {
      const b = roles().map(([, x]) => x).find((x) => x.lost);
      if (!b) return;
      try {
        await openPort(e.target, b.port.baudRate || 1_000_000);
        await b.setPort(e.target);
        b.lost = false;
        if (b === rt.bridge) rt.port = e.target;
        H.state("준비 완료", "ok");
        H.say(`USB가 다시 연결됐습니다 (${b.device}). 실행 중이던 프로그램은 다시 시작하세요.` +
          (rt.leader ? " 두 팔이 함께 빠졌었다면 '로봇 진단' 레슨으로 어느 팔이 어느 포트인지 확인하세요." : ""));
      } catch (err) { H.say(`USB를 다시 열지 못했습니다: ${err.message}. 페이지를 새로 고쳐 주세요.`); }
    });
  }

  /** The second arm: the leader, as /dev/ttyACM1 (lesson 12 drives the follower from it). On a click. */
  rt.connectLeader = async (given) => {
    if (!rt.vm || !rt.source?.startsWith("serial")) throw new Error("먼저 실제 SO-101(팔로워)로 시작하세요");
    if (rt.leader) return rt.leader;
    let p = given;
    if (!p) {
      p = (await navigator.serial.getPorts()).find((x) => x !== rt.port) ?? await navigator.serial.requestPort();
      if (p === rt.port) throw new Error("팔로워로 이미 연결한 포트입니다. 다른 포트(리더 팔)를 고르세요.");
      await openPort(p, 1_000_000);
    }
    rt.leader = await startSerialBridge(rt.vm, p, { vsockPort: 5601, device: "/dev/ttyACM1", log: (m) => H.say(m) });
    H.say("리더 팔 연결: /dev/ttyACM1. '11 로봇 진단'으로 두 팔을 확인한 뒤 '12 리더 팔로 조종하기'를 실행해 보세요.");
    return rt.leader;
  };

  /** A quiet shell command in the guest (not shown in the terminal): { out, err, code }. */
  rt.shell = async (cmd) => {
    const p = await rt.vm.spawn("sh", ["-c", cmd], { pty: false });
    const all = async (s) => { const r = s.getReader(), d = new TextDecoder(); let t = ""; for (;;) { const { value, done } = await r.read(); if (done) return t; t += d.decode(value, { stream: true }); } };
    const [out, err] = await Promise.all([all(p.stdout), all(p.stderr)]);
    const end = await ((p.ended ?? p.exited)?.catch?.(() => null) ?? null);
    return { out, err, code: end?.type === "exit" ? end.code : null };
  };
  /** Recorded demonstrations (lesson 14): [{task, episodes}] from ~/ws/data. */
  rt.listTasks = async () => {
    const r = await rt.shell(`cd ~/ws/data 2>/dev/null && for d in */; do echo "\${d%/} $(ls "$d" | grep -c '^ep_')"; done`);
    return r.out.trim().split("\n").filter(Boolean).map((l) => { const [task, n] = l.split(" "); return { task, episodes: Number(n) }; }).filter((t) => t.episodes > 0);
  };
  rt.readDemos = async (task) => {
    const r = await rt.shell(`python3 -c 'import glob, json, os, sys; print(json.dumps([json.load(open(p)) for p in sorted(glob.glob(os.path.expanduser("~/ws/data/" + sys.argv[1] + "/ep_*.json")))]))' '${task.replace(/[^\w-]/g, "")}'`);
    return JSON.parse(r.out.trim() || "[]");
  };
  /** Write a (large) text file into the guest, in chunks under unkernel's 64 KB command limit. */
  rt.writeGuestFile = async (path, text) => {
    const home = (await rt.shell("echo $HOME")).out.trim();
    for (const cmd of guestWriteScripts(path.replace(/^~/, home), text)) {
      const r = await rt.shell(cmd);
      if (r.code) throw new Error(`파일을 쓰지 못했습니다: ${r.err.trim()}`);
    }
  };

  /** The arms were the other way round: the follower's port goes to /dev/ttyACM1 and the leader's to /dev/ttyACM0. */
  rt.swapArms = async () => {
    if (!rt.leader) throw new Error("두 팔이 모두 연결돼 있어야 합니다");
    const f = rt.bridge.port, l = rt.leader.port;
    await rt.bridge.detach(); await rt.leader.detach();
    rt.bridge.attach(l); rt.leader.attach(f);
    rt.port = l;
    H.say("리더와 팔로워를 바꿨습니다: 지금 /dev/ttyACM0 = 팔로워, /dev/ttyACM1 = 리더. '로봇 진단'으로 다시 확인해 보세요.");
  };

  // opts.port: a port the page made itself (the physics lab's PhysicsSerialPort), opened here
  async function doBoot(src, { baud = 115200, port, granted = false } = {}) {
    let installed = false, begun = false;
    const P = H.progress;
    try {
      H.state("로봇 연결 중", "warn");
      if (port) { await port.open(); rt.port = port; }
      else rt.port = await openRobot(src, baud, granted);   // Web Serial asks for the device here, on the click (no await before it)
      H.connected();
      P.begin(); begun = true; P.start("robot");
      H.say(`WebRobot ${VERSION} · 장치: ${{ serial: "SO-101 (Web Serial)", serial2: "SO-101 팔로워 (Web Serial)", device: `USB 시리얼 장치 ${baud} bps`, sim: "시뮬레이터 SO-101", physics: "물리 시뮬레이션 SO-101 (Genesis)" }[src] ?? src} (USB ${JSON.stringify(rt.port.getInfo?.() ?? {})})`);

      H.state("Linux 부팅 중", "warn"); P.start("boot");
      const fetchAll = async (dir, names) => Object.fromEntries(await Promise.all(names.map(async (f) =>
        [f, await (await fetch(here(`../guest/${dir}${f}`))).text()])));
      const files = { ...(await fetchAll("", GUEST_FILES)), lessons: await fetchAll("lessons/", LESSON_FILES) };
      const prebuilt = !params.has("debian") && (await fetch(IMAGE, { method: "HEAD" }).then((r) => r.ok, () => false));
      const useNet = !prebuilt || params.has("net");   // ?net: the guest gets the network (pip, apt) via a Wisp proxy
      P.prebuilt(prebuilt);
      P.activity(prebuilt ? "WebRobot 이미지(Debian + Python + LeRobot)를 읽고 커널을 시작합니다" : "Debian 이미지를 읽고 커널을 시작합니다");
      const t0 = performance.now();
      const kernel = await createKernel({
        distro: prebuilt ? IMAGE : FALLBACK,
        ...(useNet ? { net: wispBackend(params.get("wisp") ? [params.get("wisp")] : DEFAULT_WISP_SERVERS) } : {}),
        disks: [{ kind: "data", template: "bundled" }],   // persistent (IndexedDB): the user's files and installs stay
        mounts: { "/work": files },
        memoryMiB: 1024,
        // the browser's WebGPU as a Vulkan device in the guest (lesson 10); nothing loads until a Vulkan program starts
        ...(navigator.gpu ? { vk: true } : {}),
      });
      H.say(`${prebuilt ? "WebRobot 이미지(Debian 13 + Python + LeRobot)" : "Debian"} 부팅 ${Math.round(performance.now() - t0)} ms` +
        (useNet ? " · 네트워크 켜짐" : " · 네트워크 없음(필요 없음)") +
        (navigator.gpu ? " · WebGPU 있음 (리눅스에서 Vulkan GPU로 보임)" : " · 이 브라우저는 WebGPU 없음"));
      rt.vm = kernel;

      H.state(prebuilt ? "패키지 확인 중" : "패키지 준비 중", "warn");
      if (!prebuilt) H.say("기본 Debian: python3, pyserial, socat, feetech-servo-sdk를 설치합니다 (첫 실행만 1~2분)");
      // The setup marks its stages with "@@step <name>" lines; everything else it prints is shown as the current
      // activity and, dimmed, in the output.
      await rt.run(GUEST_SETUP, {
        user: "root",
        label: prebuilt ? "check: python3, pyserial, socat, Feetech SDK" : "sudo sh guest-setup (apt: python3 python3-serial socat; pip: feetech-servo-sdk)",
        onLine: (line) => {
          const m = line.match(/^@@step (\S+)/);
          if (!m) { P.activity(line); return true; }
          if (m[1] === "installed") {
            P.finish();
            for (const id of ["apt-update", "apt-install", "pip"]) P.skip(id, prebuilt ? "이미지에 들어 있음" : "설치돼 있음");
          } else if (m[1] === "configure") P.finish();
          else { installed = true; P.start(m[1]); }
          return false;                         // marks are not shown in the output
        },
      });

      H.state("브리지 연결 중", "warn"); P.start("bridge");
      P.activity("리눅스 안에 /dev/ttyACM0를 만들고 로봇과 잇습니다");
      rt.bridge = await startSerialBridge(rt.vm, rt.port, { log: (m) => H.say(m), onTraffic: tap });
      setInterval(() => {
        const s = rt.bridge.stats, sim = rt.port.stats, l = rt.leader?.stats;
        H.stats(`bridge  to device ${s.toDevice} B   to guest ${s.toGuest} B   connections ${s.connections}` +
          (s.readErrors || s.writeErrors ? `   serial errors ${s.readErrors + s.writeErrors} (recovered; last: ${s.lastError})` : "") +
          (l ? `   leader ${l.toGuest} B` + (l.readErrors ? ` errors ${l.readErrors}` : "") : "") +
          (sim ? `   simulator packets ${sim.packets}` : ""));
      }, 500);

      P.end(true, installed);
      rt.source = src; rt.hasLeRobot = prebuilt;
      if (rt.pendingLeader) { await rt.connectLeader(rt.pendingLeader); rt.pendingLeader = null; }
      if (src === "serial" || src === "serial2")
        H.say(await rt.loadCal() ? "이 팔의 보정 값을 불러왔어요: 3D 화면과 각도가 실제 자세를 따릅니다."
          : "아직 보정하지 않은 팔이에요: 3D 화면이 실물과 다를 수 있어요. '13 로봇 보정'을 해 보세요.");
      H.state("준비 완료", "ok");
      window.h3 = { vm: rt.vm, bridge: rt.bridge, port: rt.port };          // for the console and automated tests
      return true;
    } catch (e) {
      if (begun) P.end(false);
      H.state("오류", "bad"); H.print(`\n${e.stack || e}\n`, "#f85149");
      if (/No port selected|requestPort/.test(String(e))) H.say("장치를 고르지 않았습니다. 시뮬레이터로 시작하거나 다시 시도하세요.");
      rt.vm = null;
      return false;
    }
  }

  return rt;
}
