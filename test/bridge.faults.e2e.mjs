// The bridge on a port that fails now and then, as a real USB serial adapter does (framing errors, buffer
// overruns): Web Serial errors the readable stream and offers a new one. The bridge must keep reading, so the
// guest's program sees at most a few lost replies (the Feetech SDK retries), not a dead link.
import { SimSerialPort } from "../src/so101-sim.mjs";
import { startSerialBridge } from "../src/bridge.mjs";
import { bootDebian, prepareGuest } from "../src/node-vm.mjs";

const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
const vm = await bootDebian({ mounts: { "/work": "guest" }, log });
await prepareGuest(vm, log);

const port = new SimSerialPort({ latencyMs: 1, faultEvery: 40 });
await port.open();
const bridge = await startSerialBridge(vm, port, { log });

const r = await vm.exec("python3", ["/work/so101_check.py", "/dev/ttyACM0", "300"]);
let result = null;
try { result = JSON.parse(r.stdout.trim().split("\n").pop()); } catch {}
console.log(JSON.stringify(result));
console.log("bridge:", JSON.stringify(bridge.stats), "simulator:", JSON.stringify(port.stats));
const reads = result?.sync_read_ok?.split("/").map(Number);
const ok = result && Object.keys(result.found).length === 6 && reads && reads[0] >= reads[1] * 0.8 && port.stats.faults > 5
  && bridge.stats.readErrors === port.stats.faults;
log(`faults ${port.stats.faults}, bridge recovered from ${bridge.stats.readErrors}, sync reads ${result?.sync_read_ok}: ${ok ? "PASS" : "FAIL"}`);
await bridge.close(); await port.close();
process.exit(ok ? 0 : 1);
