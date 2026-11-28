// Probe: can LeRobot's Feetech motor bus be imported in unkernel without PyTorch?
// pip install lerobot --no-deps, then add only the pure-Python packages its motor modules import.
import { bootDebian, prepareGuest } from "../src/node-vm.mjs";
const vm = await bootDebian();
await prepareGuest(vm);
const sh = async (c, user = "root") => { const r = await vm.exec("sh", ["-c", c], { user }); return (r.stdout + r.stderr).trim(); };
const t0 = performance.now();
console.log(await sh("pip3 install -q --root-user-action=ignore --break-system-packages --no-deps lerobot 2>&1 | tail -2; pip3 show lerobot | head -3"));
for (let i = 0; i < 12; i++) {
  const out = await sh("cd /tmp && python3 -c 'from lerobot.motors.feetech import FeetechMotorsBus; from lerobot.motors import Motor, MotorNormMode; print(\"IMPORT_OK\")' 2>&1 | tail -3");
  console.log(`try ${i}: ${out.split("\n").pop()}`);
  if (out.includes("IMPORT_OK")) break;
  const m = out.match(/No module named '([^'.]+)/);
  if (!m) { console.log(out); break; }
  if (m[1] === "torch") { console.log("needs torch: stop"); break; }
  const pkg = { yaml: "pyyaml", PIL: "pillow", cv2: "opencv-python-headless" }[m[1]] || m[1];
  console.log("  installing", pkg, await sh(`pip3 install -q --root-user-action=ignore --break-system-packages ${pkg} 2>&1 | tail -1`));
}
console.log(`[${Math.round((performance.now() - t0) / 1000)} s]`);
console.log(await sh("pip3 list 2>/dev/null | grep -i -E 'lerobot|draccus|deepdiff|numpy|torch|tqdm|feetech' "));
await vm.sync?.();
process.exit(0);
