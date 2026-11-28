// The serial bridge: a SerialPort-shaped object on the host (a Web Serial port in Chrome, or the simulator)
// becomes /dev/ttyACM0 inside unkernel's Linux, so unmodified Linux programs (pyserial, LeRobot) can use it.
//
//   port.readable ──▶ vsock conn ──▶ kwbox vsock connect ──▶ socat ──▶ pty /dev/ttyACM0 ──▶ Python
//   port.writable ◀── vsock conn ◀──────────────────────────────────────────────────────────┘
//
// In the guest a loop runs socat with `wait-slave`: the vsock connection opens when a program opens the device,
// and when the program closes it socat ends and the loop makes a fresh device for the next one. On the host one
// reader and one writer stay on the port for the whole session; bytes go to whichever connection is current.
// Works unchanged in the browser and in Node (both have vm.vsock and web streams).

export const GUEST_SETUP = [
  // python3, pyserial, socat (Debian), and LeRobot's Feetech SDK (PyPI): installed once, kept on the data disk
  "set -e",
  // "@@step <name>" lines mark the stage for whoever shows progress (the page); apt and pip print what they are
  // doing, so a first run of a minute or two is not a silent wait.
  "if ! command -v socat >/dev/null || ! python3 -c 'import serial, scservo_sdk' 2>/dev/null; then",
  "  echo '@@step apt-update'",
  "  apt-get update -q",
  "  echo '@@step apt-install'",
  "  DEBIAN_FRONTEND=noninteractive apt-get install -y -q python3 python3-pip python3-serial socat",
  "  echo '@@step pip'",
  "  pip3 install --progress-bar off --root-user-action=ignore --break-system-packages feetech-servo-sdk",
  "else",
  "  echo '@@step installed'",
  "fi",
  "echo '@@step configure'",
  // Python runs on an emulated CPU here, so the Feetech SDK's own work between sending and reading takes tens of
  // milliseconds; its fixed 16 ms reply budget (LATENCY_TIMER, meant for a USB adapter's latency) then times out
  // on replies that did arrive. Widen the budget for every program, LeRobot included, without changing their code.
  // (a .pth line, not sitecustomize.py: Debian ships its own sitecustomize, which comes first on sys.path)
  "SITE=$(python3 -c 'import site; print(site.getsitepackages()[0])'); mkdir -p \"$SITE\"",
  "echo 'import webrobot_feetech_latency' > \"$SITE/webrobot_feetech_latency.pth\"",
  "cat > \"$SITE/webrobot_feetech_latency.py\" <<'EOF'",
  "# webrobot: serial bridge in unkernel. Give Feetech replies FEETECH_LATENCY_MS (default 100) instead of 16 ms.",
  "import os, site, sys",
  "# .pth files run while site dirs are still being added: pyserial's dir may not be on sys.path yet",
  "for _d in site.getsitepackages():",
  "    if os.path.isdir(_d) and _d not in sys.path:",
  "        sys.path.append(_d)",
  "try:",
  "    import scservo_sdk.port_handler as _ph",
  "    _ph.LATENCY_TIMER = int(os.environ.get('FEETECH_LATENCY_MS', '100'))",
  "except Exception:",
  "    pass",
  "EOF",
  "python3 -c 'import serial, scservo_sdk.port_handler as p; print(\"ready: pyserial\", serial.__version__, \"feetech latency\", p.LATENCY_TIMER, \"ms\")'",
].join("\n");

// onTraffic(direction, bytes): optional tap on every chunk ("toDevice" from the guest, "toGuest" from the device),
// e.g. to draw the arm from the replies the guest's program asks for, with a real arm as with the simulator.
export async function startSerialBridge(vm, port, { vsockPort = 5600, device = "/dev/ttyACM0", log = () => {}, onTraffic = null } = {}) {
  const listener = vm.vsock.listen(vsockPort);
  const writer = port.writable.getWriter();
  const reader = port.readable.getReader();
  const stats = { toGuest: 0, toDevice: 0, connections: 0 };
  let current = null;          // { writer } of the connection the guest program holds now
  let closed = false;

  // device → guest: one reader for the whole session
  (async () => {
    while (!closed) {
      const { value, done } = await reader.read().catch(() => ({ done: true }));
      if (done) break;
      stats.toGuest += value.length;
      onTraffic?.("toGuest", value);
      if (current) await current.writer.write(value).catch(() => {});
    }
  })();

  // guest → device: each accepted connection replaces the previous one
  (async () => {
    while (!closed) {
      const conn = await listener.accept().catch(() => null);
      if (!conn) break;
      stats.connections++;
      if (current) { try { current.writer.releaseLock(); current.conn.close(); } catch {} }
      const cw = conn.writable.getWriter();
      current = { conn, writer: cw };
      log(`guest opened ${device} (connection ${stats.connections})`);
      (async () => {
        const r = conn.readable.getReader();
        for (;;) {
          const { value, done } = await r.read().catch(() => ({ done: true }));
          if (done) break;
          stats.toDevice += value.length;
          onTraffic?.("toDevice", value);
          await writer.write(value);
        }
        if (current?.conn === conn) current = null;
      })();
    }
  })();

  // The guest side, as root. socat makes the pty and, once the pty is opened, the vsock connection. A holder
  // process keeps the device open for the whole session, so the connection is made once, up front (the first one
  // takes ~0.6 s, longer than the Feetech SDK's 16 ms reply timeout), and programs can open and close the device
  // as often as they like without tearing it down. The holder never reads, so it takes no bytes.
  const loop = [
    `(while :; do socat -d0 PTY,link=${device},raw,echo=0,mode=666,wait-slave EXEC:'kwbox vsock connect ${vsockPort}' 2>/dev/null; sleep 0.1; done) &`,
    `while :; do [ -e ${device} ] && sleep 2147483647 < ${device}; sleep 0.1; done`,
  ].join("\n");
  const proc = await vm.spawn("sh", ["-c", loop], { pty: false, user: "root" });
  proc.stdout.cancel(); proc.stderr.cancel();
  // ready when the device exists and its connection has reached us
  const t0 = performance.now();
  while (stats.connections === 0 && performance.now() - t0 < 20000) await new Promise((res) => setTimeout(res, 50));
  if (!stats.connections) throw new Error(`bridge: the guest did not connect within 20 s`);
  log(`${device} ready in the guest (${Math.round(performance.now() - t0)} ms)`);

  return {
    stats,
    async close() {
      closed = true;
      try { proc.kill?.("SIGTERM"); } catch {}
      try { reader.releaseLock(); writer.releaseLock(); } catch {}
      try { listener.close?.(); } catch {}
    },
  };
}
