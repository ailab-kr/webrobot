// Probe: prebuilt image + rustypot (network on), then LeRobot's SerialMotorsBus through the bridge.
import { bootDebian, prepareGuest } from "../src/node-vm.mjs";
import { startSerialBridge } from "../src/bridge.mjs";
import { SimSerialPort } from "../src/so101-sim.mjs";
const vm = await bootDebian({ work: "work/rustypot-probe", image: "dist/webrobot.erofs", mounts: { "/work": "guest" } });
await prepareGuest(vm);
const sh = async (c, user = "root") => { const r = await vm.exec("sh", ["-c", c], { user }); return (r.stdout + r.stderr).trim(); };
console.log(await sh("pip3 install -q --root-user-action=ignore --break-system-packages 'rustypot>=1.13.1,<2' 2>&1 | tail -1; pip3 show rustypot | head -2"));
const port = new SimSerialPort({ latencyMs: 1 }); await port.open();
await startSerialBridge(vm, port, { log: () => {} });
console.log(await sh("cd /tmp && python3 /work/lerobot_bus.py /dev/ttyACM0 30 2>&1 | tail -8", "user"));
process.exit(0);
