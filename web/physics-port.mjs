// A SO-101 whose servos move in a physics simulation (sim/genesis/server.py, Genesis World) instead of at a fixed
// speed. The Feetech bus is still answered here, byte for byte, by the simulator's servo memory (SimSerialPort); only
// the motion comes from the server: 50 times a second the port sends what the guest wrote (goal positions, torque on
// or off) and takes back the present positions physics computed. Same shape as a Web Serial port.
import { SimSerialPort } from "../src/so101-sim.mjs";
import { STS } from "../src/feetech.mjs";

export class PhysicsSerialPort extends SimSerialPort {
  /** url: the server's WebSocket; onState(state) gets every state message (link poses, the cube) for the view. */
  constructor(url, { onState, onClose } = {}) {
    super({ latencyMs: 1 });
    this.url = url; this.onState = onState; this.onClose = onClose;
    this.info = { usbVendorId: 0, usbProductId: 0, physics: url };
    this.hello = null; this.last = null;
  }

  /** Connect and wait for the server's hello (its backend, the robot's meshes). */
  connect() {
    return new Promise((resolve, reject) => {
      const ws = this.ws = new WebSocket(this.url);
      const fail = () => reject(new Error(`물리 서버(${this.url})에 연결할 수 없습니다. 서버가 켜져 있는지 확인하세요.`));
      ws.onerror = fail;
      ws.onclose = () => { this.onClose?.(); };
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.type === "hello") { this.hello = m; ws.onerror = null; resolve(m); }
        else if (m.type === "state") this.#state(m);
      };
    });
  }

  async open() {
    await super.open();
    clearInterval(this.timer);                 // the servos no longer move by themselves: physics moves them
    let sent = "";
    this.timer = setInterval(() => {
      if (this.ws?.readyState !== 1) return;
      const servos = [...this.servos.values()];
      const msg = JSON.stringify({ type: "cmd", goal: servos.map((s) => s.get("Goal_Position")), torque: servos.map((s) => s.mem[STS.Torque_Enable[0]]) });
      if (msg !== sent) { this.ws.send(msg); sent = msg; }
    }, 20);
  }
  async close() { await super.close(); this.ws?.close(); }
  reset() { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ type: "reset" })); }

  #state(m) {
    this.last = m;
    [...this.servos.values()].forEach((s, i) => {
      const p = m.pos[i] & 0xfff, v = Math.abs(p - Math.round(s.pos));
      s.pos = p;
      s.put("Present_Position", p); s.put("Present_Velocity", Math.min(0x7fff, v * 30)); s.put("Moving", v > 1 ? 1 : 0);
    });
    this.onState?.(m);
  }
}
