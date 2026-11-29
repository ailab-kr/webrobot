// Two arms, as the page bridges them in "리더 + 팔로워" mode: the follower on /dev/ttyACM0, the leader on
// /dev/ttyACM1. The leader is moved "by hand" (its simulated servos are set directly, torque off) while lesson 12
// runs; the follower must copy the change, and the leader must never get torque.
import { existsSync } from "node:fs";
import { SimSerialPort } from "../src/so101-sim.mjs";
import { startSerialBridge } from "../src/bridge.mjs";
import { bootDebian, prepareGuest } from "../src/node-vm.mjs";

const IMAGE = existsSync("dist/webrobot.erofs") ? "dist/webrobot.erofs" : undefined;
const vm = await bootDebian({ work: "work/lessons-test", image: IMAGE, net: !IMAGE, mounts: { "/work": "guest" } });
await prepareGuest(vm);
const follower = new SimSerialPort({ latencyMs: 1, faultEvery: Number(process.env.FAULT_EVERY || 0) }); await follower.open();
const leader = new SimSerialPort({ latencyMs: 1, faultEvery: Number(process.env.FAULT_EVERY || 0) }); await leader.open();
const fb = await startSerialBridge(vm, follower, { log: () => {} });
const lb = await startSerialBridge(vm, leader, { vsockPort: 5601, device: "/dev/ttyACM1", log: () => {} });

// "⇄ 리더·팔로워 바꾸기" twice (the page's swap: detach both, attach crossed): the second swap puts them back, and
// a program must reach each arm through the right /dev node afterwards
const swap = async () => { const a = fb.port, b = lb.port; await fb.detach(); await lb.detach(); fb.attach(b); lb.attach(a); };
await swap();
const rx0 = leader.stats.rx;
await vm.exec("sh", ["-c", "cd /tmp && PYTHONPATH=/work/lessons python3 -c 'from so101 import Arm; a = Arm(); a.read_steps()'"], { user: "user" });
const swappedOk = leader.stats.rx > rx0;                        // /dev/ttyACM0 now reaches the "leader" sim
await swap();
console.log(`swap: /dev/ttyACM0 reached the other arm after one swap: ${swappedOk}`);

// the hand: after 3 s, turn the leader's pan by +400 steps (35 degrees) and its elbow by -300
setTimeout(() => {
  for (const [id, d] of [[1, 400], [3, -300]]) {
    const s = leader.servos.get(id);
    s.pos += d; s.put("Present_Position", Math.round(s.pos));
  }
}, 3000);
const maxGoal = { pan: 0 }, minGoal = { elbow: 4096 };
let leaderTorqueSeen = false;
const sampler = setInterval(() => {
  maxGoal.pan = Math.max(maxGoal.pan, follower.servos.get(1).get("Goal_Position"));
  minGoal.elbow = Math.min(minGoal.elbow, follower.servos.get(3).get("Goal_Position"));
  leaderTorqueSeen ||= [...leader.servos.values()].some((s) => s.mem[40] !== 0);
}, 20);
const r = await vm.exec("sh", ["-c", "cd /tmp && TELEOP_SECONDS=8 PYTHONPATH=/work/lessons python3 /work/lessons/12_leader_follower.py 2>&1"], { user: "user" });
console.log(r.stdout.trim().split("\n").slice(-4).join("\n"));
// the follower goes home at the end (the with block), so look at the goals it was given: the highest pan goal seen
clearInterval(sampler);
const leaderTorque = leaderTorqueSeen;
const ok = swappedOk && r.exitCode === 0 && /끝: \d+번 따라 했어요/.test(r.stdout) && !leaderTorque && maxGoal.pan >= 2048 + 380 && minGoal.elbow <= 2048 - 280;
console.log(`exit ${r.exitCode}, follower pan goal max ${maxGoal.pan} (want about 2448), elbow goal min ${minGoal.elbow} (want about 1748), leader torque ever on: ${leaderTorque}`);
console.log(ok ? "PASS" : "FAIL");
process.exit(ok ? 0 : 1);
