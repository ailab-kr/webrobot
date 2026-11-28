import { SimSerialPort } from "../src/so101-sim.mjs";
import { startSerialBridge } from "../src/bridge.mjs";
import { bootDebian } from "../src/node-vm.mjs";
const vm = await bootDebian({ mounts: { "/work": "guest" } });
const port = new SimSerialPort({ latencyMs: 1 }); await port.open();
const bridge = await startSerialBridge(vm, port);
const r = await vm.exec("python3", [process.argv[2] || "/work/rtt_probe.py"]);
console.log(r.stdout, r.stderr.slice(-500));
await bridge.close(); await port.close(); process.exit(0);
