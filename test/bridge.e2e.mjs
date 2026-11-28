// Steps 2 and 3 end to end: Debian in unkernel (Node) + the serial bridge + the simulated SO-101 on the host.
// The Python program in the guest talks to /dev/ttyACM0 with LeRobot's Feetech SDK; the bytes cross vsock to the
// simulator. Exit code 0 when the six servos are found, they move to their goals, and the loop runs.
import { SimSerialPort } from "../src/so101-sim.mjs";
import { startSerialBridge } from "../src/bridge.mjs";
import { bootDebian, prepareGuest } from "../src/node-vm.mjs";

const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
const vm = await bootDebian({ mounts: { "/work": "guest" }, log });
await prepareGuest(vm, log);

const port = new SimSerialPort({ latencyMs: 1 });
await port.open();
const bridge = await startSerialBridge(vm, port, { log });

const t0 = performance.now();
const r = await vm.exec("python3", ["/work/so101_check.py", "/dev/ttyACM0", "300"]);
log(`python3 so101_check.py: exit ${r.exitCode} in ${Math.round(performance.now() - t0)} ms`);
if (r.stderr.trim()) console.log(r.stderr.trim().split("\n").slice(-8).join("\n"));
let result = null;
try { result = JSON.parse(r.stdout.trim().split("\n").pop()); } catch {}
console.log(JSON.stringify(result, null, 1));
console.log("bridge:", JSON.stringify(bridge.stats), "simulator:", JSON.stringify(port.stats));

const ok = result && Object.keys(result.found).length === 6 && Object.values(result.found).every((m) => m === 777)
  && result.moved && JSON.stringify(result.after) === JSON.stringify(result.goals) && result.sync_read_ok === "100/100";
// without `move` the program must not write: the default a real arm gets
const before = port.stats.packets;
const ro = await vm.exec("python3", ["/work/so101_check.py", "/dev/ttyACM0"]);
let roResult = null;
try { roResult = JSON.parse(ro.stdout.trim().split("\n").pop()); } catch {}
const torqueOff = [...port.servos.values()].every((s) => s.mem[40] === 0);
const readOnlyOk = roResult && roResult.moved === false && roResult.goals === null && torqueOff
  && JSON.stringify(roResult.before) === JSON.stringify(roResult.after);
log(`read-only check: moved=${roResult?.moved} torque off on all servos=${torqueOff} (${port.stats.packets - before} packets) ${readOnlyOk ? "ok" : "FAIL"}`);
log(ok && readOnlyOk ? "PASS" : "FAIL");
await bridge.close(); await port.close();
process.exit(ok && readOnlyOk ? 0 : 1);
