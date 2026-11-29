// Every lesson in guest/lessons runs to the end against the simulated SO-101, through the bridge, on the prebuilt
// image (or plain Debian with the network when there is no image). Plus: ik() and fk() agree.
import { existsSync } from "node:fs";
import { bootDebian, prepareGuest } from "../src/node-vm.mjs";
import { startSerialBridge } from "../src/bridge.mjs";
import { SimSerialPort } from "../src/so101-sim.mjs";

const IMAGE = existsSync("dist/webrobot.erofs") ? "dist/webrobot.erofs" : undefined;
const vm = await bootDebian({ work: "work/lessons-test", image: IMAGE, net: !IMAGE, mounts: { "/work": "guest" } });
await prepareGuest(vm);
// FAULT_EVERY=n: every n-th reply is lost to a simulated serial error, as on a real USB adapter
const port = new SimSerialPort({ latencyMs: 1, faultEvery: Number(process.env.FAULT_EVERY || 0) }); await port.open();
await startSerialBridge(vm, port, { log: () => {} });

let ok = true;
const check = (cond, what) => { console.log(`${cond ? "ok  " : "FAIL"} ${what}`); ok &&= !!cond; };
const py = (cmd) => vm.exec("sh", ["-c", `cd /tmp && PYTHONPATH=/work/lessons ${cmd} 2>&1`], { user: "user" });

const rt = await py(`python3 -c '
import random
from so101 import ik, fk
worst = 0
for _ in range(300):
    x, y, z, p = random.uniform(8, 22), random.uniform(-12, 12), random.uniform(3, 25), random.choice([90, 135, 180])
    try: q = ik(x, y, z, p)
    except ValueError: continue
    fx, fy, fz = fk({**q, "wrist_roll": 0, "gripper": 0})
    worst = max(worst, abs(fx - x), abs(fy - y), abs(fz - z))
print("IKFK", worst)'`);
const worst = Number(rt.stdout.match(/IKFK (\S+)/)?.[1]);
check(worst < 1e-6, `ik() and fk() agree (worst error ${worst} cm)`);

const LESSONS = [
  ["01_hello_servo.py", /모델 = .* = 777/],
  ["02_read_pose.py", /번 읽음/],
  ["03_move_joint.py", /끝\./],
  ["04_hello_wave.py", /안녕하세요/],
  ["05_draw_shape.py", /완성/],
  ["06_pick_and_place.py", /완료/],
  ["07_teach_replay.py", /녹화 끝/],
  ["08_lerobot.py", /LEROBOT_OK sync_read 20\/20/],
  ["09_robot_show.py", /T H E {4}E N D[\s\S]*공연 시간/],
  // Node has no WebGPU: the lesson says so and plays the numpy round only. The GPU round: test/web.e2e.mjs
  ["10_gpu_brain.py", /WebGPU가 없어[\s\S]*@@view targets [-\d.,;]+[\s\S]*@@view target 0 hit[\s\S]*numpy 뇌 \(CPU\): 15초 동안 [1-9]\d*개 터치[\s\S]*도전/],
  // one arm in the simulator: the check finds six motors on the follower, no leader; teleoperation explains and stops
  ["11_check_robot.py", /모터: ID 1[\s\S]*ID 6[\s\S]*동시 읽기: 100번 중 \d+번[\s\S]*ttyACM1 없음[\s\S]*팔로워 \/dev\/ttyACM0: 모터 6\/6/],
  ["12_leader_follower.py", /리더 팔이 연결되지 않았어요/],
];
for (const [file, want] of LESSONS) {
  if (["08_lerobot.py", "10_gpu_brain.py"].includes(file) && !IMAGE) { console.log(`skip ${file} (no prebuilt image)`); continue; }
  const t0 = performance.now();
  const r = await py(`python3 -u /work/lessons/${file}`);
  const s = ((performance.now() - t0) / 1000).toFixed(1);
  check(r.exitCode === 0 && want.test(r.stdout), `${file} (${s} s)`);
  if (r.exitCode !== 0 || !want.test(r.stdout)) console.log(r.stdout.slice(-1500));
}
const end = [...port.servos.values()].map((s) => Math.round(s.pos));
console.log("simulator pose at the end:", end.join(" "));
console.log(ok ? "PASS" : "FAIL");
process.exit(ok ? 0 : 1);
