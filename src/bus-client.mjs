// A small Feetech bus client over any SerialPort-shaped object (Web Serial port or SimSerialPort).
// Used by the browser's direct mode and by the tests; inside unkernel the guest uses LeRobot's own SDK instead.
import { FrameParser, INST, BROADCAST, STS, packet, le16 } from "./feetech.mjs";

export class FeetechBus {
  constructor(port, { timeoutMs = 50 } = {}) {
    this.port = port; this.timeoutMs = timeoutMs;
    this.parser = new FrameParser(); this.waiters = [];
  }
  async start() {
    this.writer = this.port.writable.getWriter();
    this.reader = this.port.readable.getReader();
    (async () => {
      for (;;) {
        const { value, done } = await this.reader.read().catch(() => ({ done: true }));
        if (done) break;
        for (const f of this.parser.feed(value)) {
          const i = this.waiters.findIndex((w) => w.id === f.id);
          if (i >= 0) { const [w] = this.waiters.splice(i, 1); clearTimeout(w.t); w.resolve(f); }
        }
      }
    })();
  }
  async stop() { try { this.reader.releaseLock(); this.writer.releaseLock(); } catch {} }
  #expect(id) {
    return new Promise((resolve) => {
      const w = { id, resolve, t: setTimeout(() => { this.waiters.splice(this.waiters.indexOf(w), 1); resolve(null); }, this.timeoutMs) };
      this.waiters.push(w);
    });
  }
  async #tx(bytes) { await this.writer.write(bytes); }

  async ping(id) { const p = this.#expect(id); await this.#tx(packet(id, INST.PING)); return !!(await p); }
  async scan(ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
    const found = [];
    for (const id of ids) if (await this.ping(id)) found.push(id);
    return found;
  }
  async read(id, reg) {
    const [a, n] = STS[reg];
    const p = this.#expect(id); await this.#tx(packet(id, INST.READ, [a, n]));
    const f = await p; if (!f) return null;
    return f.params.reduce((v, b, k) => v | (b << (8 * k)), 0);
  }
  async write(id, reg, value) {
    const [a, n] = STS[reg];
    const p = id === BROADCAST ? null : this.#expect(id);
    await this.#tx(packet(id, INST.WRITE, [a, ...(n === 2 ? le16(value) : [value & 0xff])]));
    return p ? !!(await p) : true;
  }
  async syncRead(ids, reg) {
    const [a, n] = STS[reg];
    const ps = ids.map((id) => this.#expect(id));
    await this.#tx(packet(BROADCAST, INST.SYNC_READ, [a, n, ...ids]));
    const fs = await Promise.all(ps);
    return fs.map((f) => (f ? f.params.reduce((v, b, k) => v | (b << (8 * k)), 0) : null));
  }
  async syncWrite(reg, idValues) {
    const [a, n] = STS[reg];
    const params = [a, n];
    for (const [id, v] of idValues) params.push(id, ...(n === 2 ? le16(v) : [v & 0xff]));
    await this.#tx(packet(BROADCAST, INST.SYNC_WRITE, params));
  }
}
