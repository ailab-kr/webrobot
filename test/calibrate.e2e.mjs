// Lesson 13 with a scripted "person": two simulated arms (follower /dev/ttyACM0, leader /dev/ttyACM1) are moved
// by hand when the wizard asks (their servos set directly, torque off). The follower is built "differently":
// its L pose is not step 2048 and its elbow turns the other way. After calibration, with WEBROBOT_REAL=1:
//   - the follower reads 0 degrees in the L pose and +20 when its elbow is turned the "+" way;
//   - a goal outside the recorded range is held back (not passed to the servo);
//   - lesson 12 follows in absolute angles: the follower takes the leader's angle, not just its change.
import { existsSync } from "node:fs";
import { SimSerialPort } from "../src/so101-sim.mjs";
import { startSerialBridge } from "../src/bridge.mjs";
import { bootDebian, prepareGuest } from "../src/node-vm.mjs";

const IMAGE = existsSync("dist/webrobot.erofs") ? "dist/webrobot.erofs" : undefined;
const vm = await bootDebian({ work: "work/lessons-test", image: IMAGE, net: !IMAGE, mounts: { "/work": "guest" } });
await prepareGuest(vm);
const follower = new SimSerialPort({ latencyMs: 1 }); await follower.open();
const leader = new SimSerialPort({ latencyMs: 1 }); await leader.open();
await startSerialBridge(vm, follower, { log: () => {} });
await startSerialBridge(vm, leader, { vsockPort: 5601, device: "/dev/ttyACM1", log: () => {} });

const D = 4096 / 360;
// how each arm was "assembled": the L pose in steps, and the elbow's direction
const BUILD = { follower: { zero: 2048 + 300, elbowSign: -1 }, leader: { zero: 2048, elbowSign: 1 } };
const arms = { follower, leader };
const set = (arm, id, steps) => { const s = arms[arm].servos.get(id); s.pos = steps; s.put("Present_Position", Math.round(steps)); };
const pose = (arm, deg = {}) => {          // put an arm in the L pose plus some joints moved (degrees, our convention)
  const b = BUILD[arm];
  for (let id = 1; id <= 6; id++) {
    const sign = id === 3 ? b.elbowSign : 1;
    set(arm, id, b.zero + sign * (deg[id] || 0) * D);
  }
};
pose("follower"); pose("leader");

const sh = (cmd, env = "") => vm.spawn("sh", ["-c", `cd /tmp && ${env} PYTHONPATH=/work/lessons ${cmd} 2>&1`], { pty: false, user: "user" });
const JOINT_ID = { shoulder_pan: 1, shoulder_lift: 2, elbow_flex: 3, wrist_flex: 4, gripper: 6 };
// the person: holds the reference pose, moves each joint the "+" way and back, then sweeps the ranges
// (`low`: the far end of the sweep below the reference; 0 = the reference is at that end, as in the folded pose)
async function wizard(home, low = { 1: -90, 2: -80, 3: -70, 4: -80, 5: -120, 6: -5 }) {
  const p = await sh("python3 /work/lessons/13_calibrate.py", `WEBROBOT_REAL=1 CAL_FAST=1 HOME=${home}`);
  let arm = null, out = "";
  const reader = p.stdout.getReader(), dec = new TextDecoder();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const text = dec.decode(value, { stream: true });
    out += text;
    for (const line of text.split("\n")) {
      if (/팔로워 팔 \(/.test(line)) arm = "follower";
      if (/리더 팔 \(/.test(line)) arm = "leader";
      const m = line.match(/^\s+(\w+): /);
      if (m && JOINT_ID[m[1]]) setTimeout(() => pose(arm, { [JOINT_ID[m[1]]]: 30 }), 300);   // move it the "+" way
      if (/다시 L자 자세로/.test(line)) pose(arm);
      if (/초 동안 모든 관절을 끝에서 끝까지/.test(line)) {                                     // sweep every joint
        setTimeout(() => pose(arm, { 1: 90, 2: 80, 3: 70, 4: 80, 5: 120, 6: 40 }), 1000);
        setTimeout(() => pose(arm, low), 3000);
        setTimeout(() => pose(arm), 5000);
      }
    }
  }
  return out;
}
const out = await wizard("/tmp/calhome");
console.log(out.trim().split("\n").filter((l) => /보정 끝|elbow_flex|!|시간이/.test(l)).join("\n"));
const saved = /보정 끝!/.test(out);

// a reference taken at the end of the lift and elbow ranges (the folded rest pose): nothing is saved
const bad = await wizard("/tmp/calbad", { 1: -90, 2: 0, 3: 0, 4: -80, 5: -120, 6: -5 });
const refused = /저장하지 않았어요: shoulder_lift, elbow_flex/.test(bad) && !/보정 끝!/.test(bad);
console.log(`folded reference: ${refused ? "refused, not saved" : "NOT refused"}`);

// after calibration: read the follower in the L pose and with its elbow at +20 (its own way round)
pose("follower", { 3: 20 });
const r = await vm.exec("sh", ["-c", `cd /tmp && HOME=/tmp/calhome WEBROBOT_REAL=1 PYTHONPATH=/work/lessons python3 -c '
from so101 import Arm
a = Arm(); q = a.read(); print("READ", round(q["shoulder_pan"], 1), round(q["elbow_flex"], 1))
'`], { user: "user" });
const m = r.stdout.match(/READ (\S+) (\S+)/);
const readOk = m && Math.abs(Number(m[1])) < 1 && Math.abs(Number(m[2]) - 20) < 1;
console.log(`after calibration the follower reads pan ${m?.[1]}, elbow ${m?.[2]} (want 0 and 20)`);

// absolute teleoperation: leader at elbow +25 (and pan +30); the follower must go to the same angles
pose("follower"); pose("leader", { 1: 30, 3: 25 });
let fPanMax = 0;
const sampler = setInterval(() => { fPanMax = Math.max(fPanMax, follower.servos.get(1).get("Goal_Position")); }, 20);
const t = await vm.exec("sh", ["-c", "cd /tmp && HOME=/tmp/calhome WEBROBOT_REAL=1 TELEOP_SECONDS=3 PYTHONPATH=/work/lessons python3 /work/lessons/12_leader_follower.py 2>&1"], { user: "user" });
clearInterval(sampler);
const wantPan = BUILD.follower.zero + 30 * D;
const teleOk = /같은 각도로 움직입니다/.test(t.stdout) && Math.abs(fPanMax - wantPan) < 15;
console.log(`teleop: follower pan goal reached ${fPanMax} (want about ${Math.round(wantPan)})`);

// the library's safety around torque-on, and its streaming API, on the calibrated follower
pose("follower"); set("follower", 1, BUILD.follower.zero + 140 * D);          // pan far outside its recorded range
const lib = await vm.exec("sh", ["-c", `cd /tmp && HOME=/tmp/calhome WEBROBOT_REAL=1 PYTHONPATH=/work/lessons python3 -c '
from so101 import Arm, signed, unsigned
print("SIGN", signed(0x83B6), unsigned(-950) == 0x83B6, signed(2048))
try:
    with Arm() as arm:
        print("TORQUE ON")
except RuntimeError as e:
    print("REFUSED", "토크" in str(e))
' 2>&1`], { user: "user" });
const torque = follower.servos.get(1).mem[40];
pose("follower");
const lib2 = await vm.exec("sh", ["-c", `cd /tmp && HOME=/tmp/calhome WEBROBOT_REAL=1 PYTHONPATH=/work/lessons python3 -c '
from so101 import Arm
arm = Arm(); lim = arm.limits()["shoulder_pan"]
print("LIMITS", round(lim["min"]), round(lim["max"]), lim["max_speed"], lim["max_accel"])
with arm:
    g = arm.stream({"shoulder_pan": 60}, hz=30)
    print("STREAM", round(g["shoulder_pan"], 1))
' 2>&1`], { user: "user" });
const libOk = /SIGN -950 True 2048/.test(lib.stdout) && /REFUSED True/.test(lib.stdout) && !torque
  && /LIMITS -87 87 180\.0 439/.test(lib2.stdout) && /STREAM 6\.0/.test(lib2.stdout);
console.log(`library: ${lib.stdout.trim().split("\n").join(" | ")} | torque ${torque} | ${lib2.stdout.trim().split("\n").join(" | ")}`);

const ok = saved && refused && readOk && teleOk && libOk;
console.log(ok ? "PASS" : "FAIL");
process.exit(ok ? 0 : 1);
