// Build dist/webrobot.erofs: unkernel's Debian 13 with everything the classroom needs already installed, so the
// page boots straight to a working Linux with no network (no Wisp proxy) and no first-run install.
//
//   python3, pyserial, socat (Debian) · feetech-servo-sdk, LeRobot's motor modules + rustypot (PyPI, no PyTorch)
//   the Feetech reply budget hook (see src/bridge.mjs) · libvulkan1, glslang-tools, gpu_run (lesson 10's GPU)
//   /usr/lib/kw-distro = "webrobot"
//
// How: boot unkernel's Debian under Node with the network on and a fresh data disk, install, then tar the root
// file system to a host directory mounted in the guest, and turn it into an erofs image (label kwroot) on the host
// with the same options as unkernel's own images (zstd, fragments, dedupe). Needs: Linux host, mkfs.erofs >= 1.7.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, statSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { createKernel, fetchDistro, directBackend, nodeFs } from "unkernel";
import { bundledBoot, bundledKernelUrl, createImageFromKwsparse, openDisk } from "unkernel/node";
import { GUEST_SETUP } from "../src/bridge.mjs";

const LEROBOT = "0.7.0";
const W = "work/image-build"; const OUT = "dist/webrobot.erofs";
const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
rmSync(W, { recursive: true, force: true }); mkdirSync(`${W}/out`, { recursive: true }); mkdirSync("dist", { recursive: true });

const mod = await WebAssembly.compile(readFileSync(bundledKernelUrl));
await createImageFromKwsparse(`${W}/data.img`, bundledBoot(mod).datadisk);
const vm = await createKernel({
  distro: await fetchDistro("debian"), disks: [await openDisk(`${W}/data.img`)], net: directBackend(),
  memoryMiB: 1536, mounts: { "/out": nodeFs(`${W}/out`) },
});
const root = async (cmd) => {
  const r = await vm.exec("sh", ["-c", cmd], { user: "root" });
  if (r.exitCode !== 0) throw new Error(`failed (${r.exitCode}): ${cmd}\n${r.stdout}\n${r.stderr}`);
  return (r.stdout + r.stderr).trim();
};

log("guest setup (apt: python3 python3-pip python3-serial socat; pip: feetech-servo-sdk; latency hook)");
log((await root(GUEST_SETUP)).split("\n").pop());
log("numpy from Debian (2.2: LeRobot wants < 2.3), LeRobot's motor modules without PyTorch");
await root("DEBIAN_FRONTEND=noninteractive apt-get install -y -qq python3-numpy python3-yaml >/dev/null");
await root(`pip3 install -q --root-user-action=ignore --break-system-packages --no-deps lerobot==${LEROBOT}`);
// rustypot: LeRobot 0.7's serial motor layer (Rust, aarch64 wheel), what SerialMotorsBus talks to the port with
await root("pip3 install -q --root-user-action=ignore --break-system-packages draccus huggingface_hub 'rustypot>=1.13.1,<2'");
log(await root("cd /tmp && python3 -c 'import numpy, rustypot; from lerobot.motors import SerialMotorsBus; print(\"lerobot " + LEROBOT + " numpy\", numpy.__version__, \"rustypot ok\")'"));

// the GPU (lesson 10): the Vulkan loader, the GLSL compiler, and gpu_run built here (the compiler is removed again)
log("GPU: libvulkan1, glslang-tools, gpu_run (guest/tools/gpu_run.c)");
await root("DEBIAN_FRONTEND=noninteractive apt-get install -y -qq libvulkan1 glslang-tools gcc libc6-dev libvulkan-dev >/dev/null");
const src = await vm.exec("sh", ["-c", "cat > /tmp/gpu_run.c"], { user: "root", input: readFileSync("guest/tools/gpu_run.c", "utf8") });
if (src.exitCode !== 0) throw new Error("copying gpu_run.c failed");
await root("cc -O2 -Wall -o /usr/local/bin/gpu_run /tmp/gpu_run.c -lvulkan && rm /tmp/gpu_run.c");
await root("DEBIAN_FRONTEND=noninteractive apt-get purge -y -qq gcc libc6-dev libvulkan-dev >/dev/null && apt-get autoremove -y -qq --purge >/dev/null");
log(await root("command -v gpu_run glslangValidator && ldd /usr/local/bin/gpu_run | grep -c vulkan"));

log("clean up and name the image");
await root([
  "apt-get clean", "rm -rf /var/lib/apt/lists/* /root/.cache /home/user/.cache /var/cache/debconf/*-old",
  "find / -xdev -name __pycache__ -type d -prune -exec rm -rf {} + 2>/dev/null || true",
  "rm -rf /usr/share/doc/* /usr/share/man/* /usr/share/info/*",
  "echo webrobot > /usr/lib/kw-distro",
  `echo webrobot-debian13-lerobot${LEROBOT}-$(date +%Y%m%d) > /usr/lib/kw-image`,
].join(" && "));

log("tar the root file system to the host (inside the guest; takes a few minutes)");
const t0 = performance.now();
// the mount points and scratch directories are kept, empty (with their owner and mode: /tmp is 1777)
const EMPTY = ["proc", "sys", "dev", "run", "tmp", "data", "mnt", "media", "var/tmp"];
await root(`cd / && tar --numeric-owner --xattrs -cpf /out/rootfs.tar --exclude=./out ${EMPTY.map((d) => `--exclude='./${d}/*'`).join(" ")} .`);
log(`tar: ${(statSync(`${W}/out/rootfs.tar`).size / 1048576).toFixed(0)} MiB in ${Math.round((performance.now() - t0) / 1000)} s`);
await vm.exec("poweroff", [], { user: "root" }).catch(() => {});

// erofs straight from the tar (--tar=f): owners, modes and setuid bits come from the tar headers, so it neither
// needs root nor depends on the host file system (unpacking on a Windows drive under WSL made every file 0777 and
// root-less, which broke sudo)
log("erofs on the host, from the tar");
rmSync(OUT, { force: true });
execFileSync("mkfs.erofs", ["--tar=f", "-zzstd,level=19", "-Efragments,dedupe", "-C", "1048576", "-T", "0", "-L", "kwroot", "--quiet", OUT, `${W}/out/rootfs.tar`], { stdio: "inherit" });
const size = statSync(OUT).size;
writeFileSync("dist/webrobot.erofs.json", JSON.stringify({
  file: "webrobot.erofs", size, sha256: execFileSync("sha256sum", [OUT]).toString().split(" ")[0],
  base: "unkernel debian (0.2.0-261127-3b71fa5)", lerobot: LEROBOT, built: new Date().toISOString(),
}, null, 2));
log(`${OUT}: ${(size / 1048576).toFixed(1)} MiB`);
rmSync(W, { recursive: true, force: true });
process.exit(0);
