// The safety range on a real arm that is not calibrated yet (WEBROBOT_REAL=1, no calibration file): lesson 3
// asks for pan +45 and -45 from a pose near 0, and every joint stays within 25 degrees of where it started.
// The note must name the move's target and the angle the joint stopped at, once for each end it hits.
import { existsSync } from "node:fs";
import { SimSerialPort } from "../src/so101-sim.mjs";
import { startSerialBridge } from "../src/bridge.mjs";
import { bootDebian, prepareGuest } from "../src/node-vm.mjs";

const IMAGE = existsSync("dist/webrobot.erofs") ? "dist/webrobot.erofs" : undefined;
const vm = await bootDebian({ work: "work/lessons-test", image: IMAGE, net: !IMAGE, mounts: { "/work": "guest" } });
await prepareGuest(vm);
const arm = new SimSerialPort({ latencyMs: 1 }); await arm.open();
await startSerialBridge(vm, arm, { log: () => {} });
const D = 4096 / 360;
const s = arm.servos.get(1); s.pos = 2048 + 6 * D; s.put("Present_Position", Math.round(s.pos));   // pan at +6

const r = await vm.exec("sh", ["-c", "cd /tmp && HOME=/tmp/clamphome WEBROBOT_REAL=1 PYTHONPATH=/work/lessons python3 /work/lessons/03_move_joint.py 2>&1"], { user: "user" });
const notes = r.stdout.split("\n").filter((l) => /안전 범위/.test(l));
console.log(notes.join("\n"));
const up = notes.find((l) => /shoulder_pan은 목표 \+45° 대신 \+31°에서/.test(l));
const down = notes.find((l) => /shoulder_pan은 목표 -45° 대신 -19°에서/.test(l));
const ok = r.exitCode === 0 && !!up && !!down;
console.log(ok ? "PASS" : `FAIL (exit ${r.exitCode})`);
process.exit(ok ? 0 : 1);
