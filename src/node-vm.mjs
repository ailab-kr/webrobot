// Boot Debian in unkernel under Node with a persistent data disk (packages installed once stay installed).
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createKernel, fetchDistro, directBackend, nodeFs } from "unkernel";
import { bundledBoot, bundledKernelUrl, createImageFromKwsparse, openDisk } from "unkernel/node";
import { GUEST_SETUP } from "./bridge.mjs";

// image: a path to a prebuilt image (dist/webrobot.erofs) instead of unkernel's Debian; net: false boots offline.
export async function bootDebian({ work = "work", memoryMiB = 1024, mounts = {}, log = console.log, image, net = true } = {}) {
  mkdirSync(work, { recursive: true });
  const dataImg = `${work}/data.img`;
  if (!existsSync(dataImg)) {
    const mod = await WebAssembly.compile(readFileSync(bundledKernelUrl));
    await createImageFromKwsparse(dataImg, bundledBoot(mod).datadisk);
    log(`created ${dataImg}`);
  }
  const t0 = performance.now();
  const vm = await createKernel({
    distro: image ?? await fetchDistro("debian"),
    disks: [await openDisk(dataImg)],
    ...(net ? { net: directBackend() } : {}),
    memoryMiB,
    mounts: Object.fromEntries(Object.entries(mounts).map(([k, dir]) => [k, nodeFs(dir)])),
  });
  log(`Debian up in ${Math.round(performance.now() - t0)} ms`);
  return vm;
}

export async function prepareGuest(vm, log = console.log) {
  const t0 = performance.now();
  const r = await vm.exec("sh", ["-c", GUEST_SETUP], { user: "root" });
  log(`guest setup (${Math.round(performance.now() - t0)} ms): ${(r.stdout + r.stderr).trim().split("\n").pop()}`);
  if (r.exitCode !== 0) throw new Error(`guest setup failed:\n${r.stdout}\n${r.stderr}`);
  await vm.sync?.();
}
