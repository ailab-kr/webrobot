// A simulated SO-101 arm on a Feetech bus: six STS3215 servos (IDs 1..6) behind a USB-serial adapter.
// It has the shape of a Web Serial SerialPort (open(), readable, writable, close()), so code written for a real
// port runs unchanged against it. Servo memory follows the STS3215 control table; with torque on, the present
// position moves toward the goal at a fixed speed. Replies come after `latencyMs` to mimic a real bus.
import { FrameParser, INST, BROADCAST, STS, STS3215_MODEL, statusPacket, le16 } from "./feetech.mjs";

export const SO101_JOINTS = ["shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll", "gripper"];

class Servo {
  constructor(id) {
    this.mem = new Uint8Array(256);
    const put = (reg, v) => { const [a, n] = STS[reg]; for (let k = 0; k < n; k++) this.mem[a + k] = (v >> (8 * k)) & 0xff; };
    put("Model_Number", STS3215_MODEL); put("ID", id); put("Baud_Rate", 0); put("Return_Delay_Time", 0);
    put("Min_Position_Limit", 0); put("Max_Position_Limit", 4095); put("P_Coefficient", 32); put("Torque_Limit", 1000);
    put("Max_Torque_Limit", 1000);
    put("Present_Voltage", 74); put("Present_Temperature", 31); put("Lock", 1);
    this.pos = 2048; this.put = put;
    put("Present_Position", this.pos); put("Goal_Position", this.pos);
  }
  get(reg) { const [a, n] = STS[reg]; let v = 0; for (let k = 0; k < n; k++) v |= this.mem[a + k] << (8 * k); return v; }
  step(dt) {  // move toward the goal at ~2000 steps/s (an STS3215 at 12 V is near 3000)
    const torque = this.mem[STS.Torque_Enable[0]];
    const goal = this.get("Goal_Position");
    let vel = 0;
    if (torque && goal !== Math.round(this.pos)) {
      const d = goal - this.pos, maxd = 2000 * dt;
      this.pos += Math.abs(d) <= maxd ? d : Math.sign(d) * maxd;
      vel = Math.round(Math.min(Math.abs(d), maxd) / dt);
    }
    this.put("Present_Position", Math.round(this.pos) & 0xfff);
    this.put("Present_Velocity", vel);
    this.put("Moving", vel ? 1 : 0);
  }
}

export class SimSerialPort {
  // faultEvery: every that many replies, fail the way a real Web Serial port does on a framing error or a buffer
  // overrun: the current readable stream errors (that reply is lost) and port.readable becomes a new stream.
  constructor({ ids = [1, 2, 3, 4, 5, 6], latencyMs = 1, faultEvery = 0 } = {}) {
    this.servos = new Map(ids.map((id) => [id, new Servo(id)]));
    this.latencyMs = latencyMs;
    this.faultEvery = faultEvery;
    this.replies = 0;
    this.parser = new FrameParser();
    this.stats = { rx: 0, tx: 0, packets: 0 };
    this.readable = null; this.writable = null;
    this.info = { usbVendorId: 0x1a86, usbProductId: 0x55d3 };  // what a CH343 adapter reports; simulated
  }
  getInfo() { return this.info; }
  async open() {
    let last = performance.now();
    this.timer = setInterval(() => {
      const now = performance.now(), dt = (now - last) / 1000; last = now;
      for (const s of this.servos.values()) s.step(dt);
    }, 5);
    this.readable = new ReadableStream({ start: (c) => { this.ctl = c; } });
    this.writable = new WritableStream({ write: (chunk) => this.#receive(chunk) });
  }
  async close() { clearInterval(this.timer); try { this.ctl.close(); } catch {} }

  #send(bytes) {
    this.stats.tx += bytes.length;
    if (this.faultEvery && ++this.replies % this.faultEvery === 0) {
      this.stats.faults = (this.stats.faults || 0) + 1;
      const old = this.ctl;
      this.readable = new ReadableStream({ start: (c) => { this.ctl = c; } });
      try { old.error(new DOMException("simulated buffer overrun", "BufferOverrunError")); } catch {}
      return;
    }
    setTimeout(() => { try { this.ctl.enqueue(bytes); } catch {} }, this.latencyMs);
  }
  #receive(chunk) {
    this.stats.rx += chunk.length;
    for (const f of this.parser.feed(chunk)) { this.stats.packets++; this.#handle(f); }
  }
  #handle({ id, code, params }) {
    const reply = (sid, data = []) => this.#send(statusPacket(sid, 0, data));
    const read = (s, addr, n) => Array.from(s.mem.slice(addr, addr + n));
    switch (code) {
      case INST.PING:
        if (id === BROADCAST) for (const sid of this.servos.keys()) reply(sid);
        else if (this.servos.has(id)) reply(id);
        break;
      case INST.READ: {
        const s = this.servos.get(id);
        if (s) reply(id, read(s, params[0], params[1]));
        break;
      }
      case INST.WRITE: case INST.REG_WRITE: {
        const targets = id === BROADCAST ? [...this.servos.values()] : [this.servos.get(id)].filter(Boolean);
        for (const s of targets) s.mem.set(params.slice(1), params[0]);
        if (id !== BROADCAST && targets.length) reply(id);
        break;
      }
      case INST.SYNC_READ: {
        const [addr, n, ...ids] = params;
        for (const sid of ids) { const s = this.servos.get(sid); if (s) reply(sid, read(s, addr, n)); }
        break;
      }
      case INST.SYNC_WRITE: {
        const [addr, n, ...rest] = params;
        for (let i = 0; i + n < rest.length + 1; i += n + 1) {
          const s = this.servos.get(rest[i]);
          if (s) s.mem.set(rest.slice(i + 1, i + 1 + n), addr);
        }
        break;
      }
    }
  }
}

export { le16 };
