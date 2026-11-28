// Probe: what the Debian image has, and whether vsock carries bytes both ways.
import { createKernel, fetchDistro, directBackend } from "unkernel";

const t0 = performance.now();
const vm = await createKernel({ distro: await fetchDistro("debian"), net: directBackend(), memoryMiB: 1024 });
const ms = () => Math.round(performance.now() - t0);
const sh = async (cmd, user) => {
  const r = await vm.exec("sh", ["-c", cmd], user ? { user } : {});
  return (r.stdout + r.stderr).trim();
};
console.log(`[${ms()} ms] booted`);
console.log("os:", await sh(". /etc/os-release; echo $PRETTY_NAME; uname -mr"));
console.log("have:", await sh("for c in python3 pip3 socat stty; do command -v $c >/dev/null && echo -n \"$c \" || echo -n \"(no $c) \"; done"));

// vsock round trip: host listens, guest echoes through kwbox
const lis = vm.vsock.listen(5000);
vm.exec("sh", ["-c", "kwbox vsock connect 5000 < /dev/null > /tmp/got & sleep 0; printf 'from-guest\\n' | kwbox vsock connect 5000"]);
const c1 = await lis.accept();
const c2 = await lis.accept();
for (const c of [c1, c2]) {
  const w = c.writable.getWriter(); await w.write(new TextEncoder().encode("from-host\n")); await w.close();
}
const texts = await Promise.all([c1, c2].map((c) => new Response(c.readable).text()));
console.log("vsock host got:", JSON.stringify(texts));
console.log(`[${ms()} ms] apt install python3 python3-serial socat ...`);
console.log(await sh("apt-get update -qq >/dev/null 2>&1; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq python3 python3-serial socat >/dev/null 2>&1; echo rc=$?; python3 --version; python3 -c 'import serial; print(\"pyserial\", serial.__version__)'", "root"));
console.log(`[${ms()} ms] done`);
vm.stop?.();
process.exit(0);
