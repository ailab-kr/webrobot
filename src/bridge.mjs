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
  "# ■ 정지 sends SIGINT: say so in one line instead of a KeyboardInterrupt traceback (with-blocks still clean up)",
  "_hook = sys.excepthook",
  "def _stopped(t, v, tb):",
  "    if issubclass(t, KeyboardInterrupt):",
  "        print('\\n■ 멈췄어요 (정지 버튼).', file=sys.stderr)",
  "    else:",
  "        _hook(t, v, tb)",
  "sys.excepthook = _stopped",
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
//
// A real USB serial port fails now and then: a framing error, a break, the browser's buffer overrunning while the
// page was busy. Web Serial then errors the readable stream and gives port.readable a fresh one (a "non-fatal"
// error); only when the device is gone does port.readable stay null. So the reader below starts over on every
// error, and the writer is taken anew when a write fails. The bytes in flight at the error are lost; the guest's
// program sees a missed reply, which the Feetech SDK (and so101.py) retries. setPort() swaps in a reopened port
// after the USB device was unplugged and plugged back, without restarting Linux.
export async function startSerialBridge(vm, port, { vsockPort = 5600, device = "/dev/ttyACM0", log = () => {}, onTraffic = null } = {}) {
  const listener = vm.vsock.listen(vsockPort);
  let writer = port.writable.getWriter();
  let reader = null;
  const stats = { toGuest: 0, toDevice: 0, connections: 0, readErrors: 0, writeErrors: 0, lastError: "" };
  let current = null;          // { writer } of the connection the guest program holds now
  let closed = false;
  const nap = (ms) => new Promise((res) => setTimeout(res, ms));
  const note = (kind, e) => { stats[kind]++; stats.lastError = `${e?.name || "Error"}: ${e?.message || e}`; };

  // device → guest: a reader on whatever port.readable is now, taken again after every error
  (async () => {
    while (!closed) {
      const p = port;                                           // null while detached
      if (!p?.readable) { await nap(100); continue; }           // the device is gone (or being reopened)
      try { reader = p.readable.getReader(); } catch { await nap(50); continue; }      // still locked: a moment
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          stats.toGuest += value.length;
          onTraffic?.("toGuest", value);
          if (current) await current.writer.write(value).catch(() => {});
        }
      } catch (e) {
        if (!closed && port === p) { note("readErrors", e); log(`serial read error (recovered): ${stats.lastError}`); }
      } finally {
        try { reader.releaseLock(); } catch {}
        reader = null;
      }
      if (!closed) await nap(5);
    }
  })();

  async function toDevice(value) {
    for (let attempt = 0; attempt < 3 && !closed; attempt++) {
      if (!writer) { await nap(50); if (port?.writable && !writer) try { writer = port.writable.getWriter(); } catch {} continue; }
      try { await writer.write(value); return; } catch (e) {
        note("writeErrors", e);
        try { writer.releaseLock(); } catch {}
        await nap(20);
        try { if (port.writable) writer = port.writable.getWriter(); } catch {}
      }
    }
  }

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
          await toDevice(value);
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
    device,
    get port() { return port; },
    /** Let go of the port (reader and writer), keeping /dev in Linux; attach() gives it a port again. */
    async detach() {
      const old = reader;
      port = null;                                    // first: the read loop must not take the old port again
      // releaseLock, not cancel: the pending read fails and the stream stays usable for whoever takes the port next
      try { old?.releaseLock(); } catch {}
      await nap(10);
      try { writer?.releaseLock(); } catch {}
      writer = null;
    },
    attach(p) {
      port = p;
      writer = port.writable.getWriter();
    },
    /** Carry on with another (re)opened port: the same device plugged back in. Linux keeps its /dev node. */
    async setPort(p) {
      await this.detach();
      this.attach(p);
      log(`${device}: the device is back`);
    },
    async close() {
      closed = true;
      try { proc.kill?.("SIGTERM"); } catch {}
      try { await reader?.cancel(); } catch {}
      try { reader?.releaseLock(); writer.releaseLock(); } catch {}
      try { listener.close?.(); } catch {}
    },
  };
}
