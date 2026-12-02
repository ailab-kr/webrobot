// The robot station's guest side (guest/lessons/jobkit.py) on simulated arms, as the station runs it:
//  - a JOB turned into Python (web/job.mjs toPython) moves the follower: it arrives at the taught points, MOVL keeps
//    the tip on a straight line, the speed override slows it down, the gripper only moves on GRIP;
//  - teach mode: the leader, moved "by hand", drives the follower, and the poses the station would save follow it.
import { existsSync } from "node:fs";
import { SimSerialPort } from "../src/so101-sim.mjs";
import { startSerialBridge } from "../src/bridge.mjs";
import { bootDebian, prepareGuest } from "../src/node-vm.mjs";
import * as J from "../web/job.mjs";
import { EXAMPLES } from "../web/job-examples.mjs";

const IMAGE = existsSync("dist/webrobot.erofs") ? "dist/webrobot.erofs" : undefined;
const vm = await bootDebian({ work: "work/lessons-test", image: IMAGE, net: !IMAGE, mounts: { "/work": "guest" } });
await prepareGuest(vm);
const follower = new SimSerialPort({ latencyMs: 1 }); await follower.open();
const leader = new SimSerialPort({ latencyMs: 1 }); await leader.open();
await startSerialBridge(vm, follower, { log: () => {} });
await startSerialBridge(vm, leader, { vsockPort: 5601, device: "/dev/ttyACM1", log: () => {} });

let ok = true;
const expect = (cond, what) => { console.log(`${cond ? "ok  " : "FAIL"} ${what}`); ok &&= !!cond; };
const poses = (out) => out.split("\n").filter((l) => l.startsWith("@@pose ")).map((l) => l.slice(7).split(",").map(Number));
const writeFile = async (path, text) => vm.exec("sh", ["-c", `cat > ${path} <<'EOF_JOB'\n${text}\nEOF_JOB`], { user: "user" });

// 1. the pick example, then a short program checked against the twin
const p = EXAMPLES.pick();
await writeFile("/tmp/job.py", J.toPython(p));
let t0 = Date.now();
let r = await vm.exec("sh", ["-c", "cd /tmp && PYTHONPATH=/work/lessons JOB_SPEED=100 python3 -u job.py 2>&1"], { user: "user" });
const full = (Date.now() - t0) / 1000;
const steps = r.stdout.split("\n").filter((l) => l.startsWith("@@job step")).length;
expect(r.exitCode === 0 && /JOB 끝/.test(r.stdout) && steps === p.steps.length, `pick example runs all ${p.steps.length} lines (${steps}), exit ${r.exitCode}${r.exitCode ? "\n" + r.stdout.slice(-600) : ""}`);
// the pose before "JOB 끝" is the last point (approach B), gripper open
const before = r.stdout.split("JOB 끝")[0], last = poses(before).at(-1), want = p.points.find((x) => x.name === "접근B").q;
expect(last && last.slice(0, 5).every((v, i) => Math.abs(v - want[i]) < 1.5) && last[5] > 35, `ends at 접근B (${last?.map((v) => v.toFixed(1))})` +
  (process.env.DEBUG ? `\n${before.split("\n").filter((l) => l.startsWith("@@")).slice(-6).join("\n")}` : ""));
// while carrying (between closing and opening), the gripper stays closed
const ps = poses(before), closedRun = ps.filter((q) => q[5] < 1).length;
expect(closedRun > 20, `the gripper stays closed through the moves after GRIP 닫기 (${closedRun} poses)`);

// 2. MOVL is straight; JOB_SPEED=50 takes about twice as long
const a = J.ik(22, 8, 12, 150), b = J.ik(22, -8, 12, 150);
const line = { ...J.emptyProgram("9팀"), points: [{ name: "A", q: [...a, 0, 40] }, { name: "B", q: [...b, 0, 40] }],
  steps: [{ op: "MOVJ", p: "A", t: 1.5 }, { op: "MOVL", p: "B", t: 2 }] };
await writeFile("/tmp/line.py", J.toPython(line));
const timed = async (speed) => {
  const t = Date.now();
  const x = await vm.exec("sh", ["-c", `cd /tmp && PYTHONPATH=/work/lessons JOB_SPEED=${speed} python3 -u line.py 2>&1`], { user: "user" });
  return { x, s: (Date.now() - t) / 1000 };
};
const f100 = await timed(100), f50 = await timed(50);
const movl = poses(f100.x.stdout.split("@@job step 1")[1].split("JOB 끝")[0]);
const off = Math.max(...movl.map((q) => Math.abs(J.fk(q).x - 22) + Math.abs(J.fk(q).z - 12)));
expect(f100.x.exitCode === 0 && movl.length > 10 && off < 0.3, `MOVL: the tip stays on the line x=22 z=12 (largest drift ${off.toFixed(2)} cm, ${movl.length} poses)`);
expect(f50.x.exitCode === 0 && f50.s > f100.s + 2.5, `speed override: 50% took ${f50.s.toFixed(1)} s, 100% ${f100.s.toFixed(1)} s`);

// 3. teach: the leader is turned by hand; the follower's poses (what the station saves) follow
setTimeout(() => { const s = leader.servos.get(1); s.pos += 400; s.put("Present_Position", Math.round(s.pos)); }, 3000);
r = await vm.exec("sh", ["-c", "cd /tmp && TEACH_SECONDS=6 PYTHONPATH=/work/lessons python3 -u /work/lessons/jobkit.py teach 2>&1"], { user: "user" });
const tp = poses(r.stdout), pan0 = tp[0]?.[0], panMax = Math.max(...tp.map((q) => q[0]));
const leaderTorque = [...leader.servos.values()].some((s) => s.mem[40] !== 0);
expect(r.exitCode === 0 && tp.length > 20 && panMax - pan0 > 30 && !leaderTorque, `teach: follower pan followed the leader by ${(panMax - pan0).toFixed(1)}° (want ~35), ${tp.length} poses, leader torque never on: ${!leaderTorque}`);

console.log(`(pick example took ${full.toFixed(1)} s)`);
console.log(ok ? "PASS" : "FAIL");
process.exit(ok ? 0 : 1);
