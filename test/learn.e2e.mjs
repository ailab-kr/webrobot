// Imitation learning end to end, on the simulated arm:
//   1. lesson 14 records demonstrations while a scripted "hand" moves the arm (torque off) through a motion;
//   2. sim/genesis/arena/learn.py trains a policy on them (CPU here; the classroom server uses its GPU);
//   3. the model goes into the guest the way the page puts it there (in chunks), and lesson 15 runs it.
// The trained policy must follow the demonstrated motion closely; the same network before learning must not.
//   LEARN_PY=/path/to/python (with torch) node test/learn.e2e.mjs
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { SimSerialPort } from "../src/so101-sim.mjs";
import { startSerialBridge } from "../src/bridge.mjs";
import { bootDebian, prepareGuest } from "../src/node-vm.mjs";
import { guestWriteScripts } from "../web/guest-files.mjs";

const PY = process.env.LEARN_PY || "/root/dev/genesis-lab/.venv/bin/python";
const IMAGE = existsSync("dist/webrobot.erofs") ? "dist/webrobot.erofs" : undefined;
const vm = await bootDebian({ work: "work/lessons-test", image: IMAGE, net: !IMAGE, mounts: { "/work": "guest" } });
await prepareGuest(vm);
const arm = new SimSerialPort({ latencyMs: 1 }); await arm.open();
await startSerialBridge(vm, arm, { log: () => {} });
const D = 4096 / 360;
const pose = (deg) => deg.forEach((d, k) => { const s = arm.servos.get(k + 1); s.pos = 2048 + d * D; s.put("Present_Position", Math.round(s.pos)); });
// the demonstrated motion over T seconds: wave the base, dip the elbow, open the gripper
const T = 3;
const motion = (t, amp) => [amp * Math.sin(2 * Math.PI * t / T), 10 * Math.sin(Math.PI * t / T), -25 * (1 - Math.cos(2 * Math.PI * t / T)) / 2, 0, 0, 20 * t / T];
pose([0, 0, 0, 0, 0, 0]);

const env = "TASK=wave DEMO_EPISODES=4 DEMO_SECONDS=3 DEMO_FAST=1 HOME=/tmp/learnhome";
await vm.exec("sh", ["-c", "rm -rf /tmp/learnhome; mkdir -p /tmp/learnhome"], { user: "user" });
const p = await vm.spawn("sh", ["-c", `cd /tmp && ${env} PYTHONPATH=/work/lessons python3 /work/lessons/14_record_demos.py 2>&1`], { pty: false, user: "user" });
const reader = p.stdout.getReader(), dec = new TextDecoder();
let out = "", ep = 0, timer = null;
for (;;) {
  const { value, done } = await reader.read();
  if (done) break;
  const text = dec.decode(value, { stream: true });
  out += text;
  if (/녹화 시작/.test(text)) {                        // the hand plays the motion, a little different each time
    const amp = 30 + 4 * (ep++ % 3), t0 = Date.now();
    clearInterval(timer);
    timer = setInterval(() => { const t = (Date.now() - t0) / 1000; pose(motion(Math.min(t, T), amp)); if (t > T + 0.3) { clearInterval(timer); pose([0, 0, 0, 0, 0, 0]); } }, 20);
  }
}
console.log(out.trim().split("\n").filter((l) => /저장|모두/.test(l)).join("\n"));

// the dataset, as the page reads it
const dump = await vm.exec("sh", ["-c", "cd /tmp && HOME=/tmp/learnhome PYTHONPATH=/work/lessons python3 -c 'import json; from policy import demos; print(json.dumps(demos(\"wave\")))'"], { user: "user" });
const episodes = JSON.parse(dump.stdout.trim().split("\n").pop());
const t0 = Date.now();
const model = await new Promise((resolve, reject) => {
  const tr = spawn(PY, ["-m", "arena.learn"], { cwd: "sim/genesis", stdio: ["pipe", "pipe", "inherit"] });
  let buf = "", last = null;
  tr.stdout.on("data", (d) => {
    buf += d; const lines = buf.split("\n"); buf = lines.pop();
    for (const l of lines) { const m = JSON.parse(l); if (m.type === "learn_progress") last = m; if (m.type === "learn_done") resolve(m.model); if (m.type === "learn_error") reject(new Error(m.error)); }
  });
  tr.on("exit", (c) => { if (c) reject(new Error(`learn exited ${c} (last ${JSON.stringify(last)})`)); });
  tr.stdin.end(JSON.stringify({ name: "wave", episodes, epochs: 400 }));
});
console.log(`trained on ${model.device}: ${model.samples} samples in ${model.seconds} s (wall ${((Date.now() - t0) / 1000).toFixed(1)} s), loss ${model.final_loss_deg2} deg^2`);

// into the guest, in chunks under unkernel's command limit (the page does the same)
for (const cmd of guestWriteScripts("/tmp/learnhome/ws/models/wave.json", JSON.stringify(model))) {
  const r = await vm.exec("sh", ["-c", cmd], { user: "user" });
  if (r.exitCode) throw new Error(`write failed: ${r.stderr}`);
}
const run = async (which) => {
  pose([0, 0, 0, 0, 0, 0]);
  const r = await vm.exec("sh", ["-c", `cd /tmp && TASK=wave WHICH=${which} HOME=/tmp/learnhome PYTHONPATH=/work/lessons python3 /work/lessons/15_run_policy.py 2>&1`], { user: "user" });
  for (const s of arm.servos.values()) s.mem[40] = 0;
  const err = Number(r.stdout.match(/평균 ([\d.]+)°/)?.[1]);
  console.log(`${which}: ${r.stdout.trim().split("\n").filter((l) => /정책|차이|Error/.test(l)).join(" | ")}`);
  return err;
};
const trained = await run("trained"), untrained = await run("untrained");
const ok = episodes.length === 4 && trained < 6 && untrained > trained * 2;
console.log(`follows the demonstration: trained ${trained}°, untrained ${untrained}° → ${ok ? "PASS" : "FAIL"}`);
process.exit(ok ? 0 : 1);
