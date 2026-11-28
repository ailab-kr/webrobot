// wave.py on an arm that is NOT at the middle position, the case of a real arm resting folded.
// Debian in unkernel (Node) + the serial bridge + the simulator; every byte the guest sends is inspected.
// Passes when: the first goal written is the pose the arm is in and torque comes on only after it; no goal ever
// leaves start ± the allowed amplitude or the servo's limits; at the end the arm is back at its start, torque is
// off and the acceleration register is restored. And: with a servo missing, nothing at all is written.
import { SimSerialPort } from "../src/so101-sim.mjs";
import { startSerialBridge } from "../src/bridge.mjs";
import { bootDebian, prepareGuest } from "../src/node-vm.mjs";
import { FrameParser, INST, STS } from "../src/feetech.mjs";

const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
let ok = true;
const expect = (cond, what) => { log(`${cond ? "ok  " : "FAIL"} ${what}`); ok &&= !!cond; };
const AMP = 150, IDS = [1, 2, 3, 4, 5, 6];
const START = { 1: 300, 2: 3900, 3: 2048, 4: 60, 5: 4050, 6: 1000 };
const LIMITS = { 6: [900, 1100] };                       // a tight range on the gripper
const allowed = (id) => { const [lo, hi] = LIMITS[id] ?? [0, 4095]; return Math.min(id === 6 ? Math.floor(AMP * 0.6) : AMP, START[id] - lo, hi - START[id]); };

function armAt(start, ids = IDS) {
  const port = new SimSerialPort({ ids, latencyMs: 1 });
  for (const [id, s] of port.servos) {
    s.pos = start[id]; s.put("Present_Position", start[id]); s.put("Goal_Position", start[id]);
    if (LIMITS[id]) { s.put("Min_Position_Limit", LIMITS[id][0]); s.put("Max_Position_Limit", LIMITS[id][1]); }
    s.mem[STS.Acceleration[0]] = 7;                      // a value to find restored afterwards
  }
  return port;
}
// every instruction the guest sends, in order
function watch() {
  const parser = new FrameParser(), seen = [];
  return { seen, tap: (dir, bytes) => { if (dir === "toDevice") for (const f of parser.feed(bytes)) seen.push(f); } };
}
const isWrite = (f) => [INST.WRITE, INST.REG_WRITE, INST.SYNC_WRITE].includes(f.code);

const vm = await bootDebian({ mounts: { "/work": "guest" }, log });
await prepareGuest(vm, log);

// 1. an arm away from the middle
{
  const port = armAt(START); await port.open();
  const w = watch();
  const bridge = await startSerialBridge(vm, port, { log, onTraffic: w.tap });
  const r = await vm.exec("python3", ["/work/wave.py", "4", "/dev/ttyACM0", String(AMP)]);
  log(`wave.py: exit ${r.exitCode}; ${r.stdout.trim().split("\n").pop()}`);
  expect(r.exitCode === 0, "wave.py ran");
  const goals = [];                                      // [{id: goal}] per sync write of Goal_Position
  let firstGoalAt = -1, torqueOnAt = -1;
  w.seen.forEach((f, n) => {
    if (f.code === INST.SYNC_WRITE && f.params[0] === STS.Goal_Position[0]) {
      const g = {}; for (let i = 2; i + 2 < f.params.length; i += 3) g[f.params[i]] = f.params[i + 1] | (f.params[i + 2] << 8);
      if (firstGoalAt < 0) firstGoalAt = n;
      goals.push(g);
    }
    if (f.code === INST.WRITE && f.params[0] === STS.Torque_Enable[0] && f.params[1] === 1 && torqueOnAt < 0) torqueOnAt = n;
  });
  expect(goals.length > 20, `goals were written (${goals.length} sync writes)`);
  expect(IDS.every((id) => goals[0][id] === START[id]), "the first goal is the pose the arm is in");
  expect(firstGoalAt >= 0 && torqueOnAt > firstGoalAt, "torque comes on only after that goal");
  const worst = Object.fromEntries(IDS.map((id) => [id, Math.max(...goals.map((g) => Math.abs(g[id] - START[id])))]));
  expect(IDS.every((id) => worst[id] <= allowed(id)), `no goal leaves start ± allowed: worst ${JSON.stringify(worst)}, allowed ${JSON.stringify(Object.fromEntries(IDS.map((id) => [id, allowed(id)])))}`);
  expect(goals.every((g) => g[6] >= 900 && g[6] <= 1100), "the gripper's goals stay inside its 900..1100 limits");
  expect(IDS.some((id) => worst[id] > 30), "the arm did move");
  const early = goals.slice(1, 4).map((g) => Math.max(...IDS.map((id) => Math.abs(g[id] - START[id]))));
  expect(Math.max(...early) < AMP / 2, `the motion grows from zero (first goals within ${Math.max(...early)} steps)`);
  await new Promise((res) => setTimeout(res, 300));
  const servos = [...port.servos.entries()];
  expect(servos.every(([, s]) => s.mem[STS.Torque_Enable[0]] === 0), "torque is off at the end");
  expect(servos.every(([id, s]) => Math.abs(Math.round(s.pos) - START[id]) <= 1), `the arm is back at its start: ${servos.map(([, s]) => Math.round(s.pos))}`);
  expect(servos.every(([, s]) => s.mem[STS.Acceleration[0]] === 7), "the acceleration register is restored");
  await bridge.close(); await port.close();
}

// 2. a servo does not answer: nothing may be written
{
  const port = armAt(START, [1, 2, 3, 4, 5]); await port.open();
  const w = watch();
  const bridge = await startSerialBridge(vm, port, { log, vsockPort: 5601, device: "/dev/ttyACM1", onTraffic: w.tap });
  const r = await vm.exec("python3", ["/work/wave.py", "2", "/dev/ttyACM1", String(AMP)]);
  log(`wave.py with servo 6 missing: exit ${r.exitCode}; ${(r.stderr.trim().split("\n").pop() || "").slice(0, 120)}`);
  expect(r.exitCode !== 0, "wave.py refuses to run");
  expect(w.seen.length > 0 && !w.seen.some(isWrite), `nothing was written (${w.seen.length} instructions, all reads)`);
  expect([...port.servos.values()].every((s) => s.mem[STS.Torque_Enable[0]] === 0), "torque was not touched");
  await bridge.close(); await port.close();
}

log(ok ? "PASS" : "FAIL");
process.exit(ok ? 0 : 1);
