// The prebuilt image (npm run build:image): boots with no network, needs no install, and LeRobot's own
// FeetechMotorsBus reads the simulated SO-101 through the serial bridge.
import { existsSync } from "node:fs";
import { bootDebian, prepareGuest } from "../src/node-vm.mjs";
import { startSerialBridge } from "../src/bridge.mjs";
import { SimSerialPort } from "../src/so101-sim.mjs";

const IMAGE = "dist/webrobot.erofs";
if (!existsSync(IMAGE)) { console.log(`skip: no ${IMAGE} (npm run build:image)`); process.exit(0); }
const fail = (m) => { console.error("FAIL:", m); process.exit(1); };

const vm = await bootDebian({ work: "work/image-test", image: IMAGE, net: false, mounts: { "/work": "guest" } });
const t0 = performance.now();
await prepareGuest(vm);   // must only check: there is no network to install from
const setupMs = performance.now() - t0;
if (setupMs > 30000) fail(`setup took ${Math.round(setupMs)} ms: did it try to install?`);

const port = new SimSerialPort({ latencyMs: 1 }); await port.open();
await startSerialBridge(vm, port, { log: () => {} });
const r = await vm.exec("sh", ["-c", "cd /tmp && python3 /work/lerobot_bus.py /dev/ttyACM0 30 2>&1"], { user: "user" });
console.log(r.stdout.trim());
const m = r.stdout.match(/LEROBOT_OK sync_read (\d+)\/30/);
if (!m || Number(m[1]) < 28) fail("LeRobot's bus did not read the arm");
console.log(`PASS: offline image, setup check ${Math.round(setupMs)} ms, LeRobot SerialMotorsBus ${m[1]}/30`);
process.exit(0);
