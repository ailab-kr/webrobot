// Feetech SCS/STS serial bus protocol (the servos of the LeRobot SO-100/SO-101 arms, STS3215).
// Packet:  FF FF ID LEN INSTR PARAMS... CHECKSUM      LEN = params + 2
// Status:  FF FF ID LEN ERROR PARAMS... CHECKSUM
// CHECKSUM = ~(ID + LEN + INSTR/ERROR + sum(PARAMS)) & 0xFF. STS values are little-endian
// (LeRobot uses protocol 0 for the STS3215).

export const INST = { PING: 0x01, READ: 0x02, WRITE: 0x03, REG_WRITE: 0x04, ACTION: 0x05, SYNC_READ: 0x82, SYNC_WRITE: 0x83 };
export const BROADCAST = 0xfe;

// STS3215 control table: the registers LeRobot's FeetechMotorsBus uses (address, size in bytes).
export const STS = {
  Model_Number: [3, 2], ID: [5, 1], Baud_Rate: [6, 1], Return_Delay_Time: [7, 1],
  Min_Position_Limit: [9, 2], Max_Position_Limit: [11, 2], Max_Torque_Limit: [16, 2], P_Coefficient: [21, 1], D_Coefficient: [22, 1],
  I_Coefficient: [23, 1], Homing_Offset: [31, 2], Operating_Mode: [33, 1], Torque_Enable: [40, 1],
  Acceleration: [41, 1], Goal_Position: [42, 2], Goal_Time: [44, 2], Goal_Velocity: [46, 2], Torque_Limit: [48, 2],
  Lock: [55, 1], Present_Position: [56, 2], Present_Velocity: [58, 2], Present_Load: [60, 2],
  Present_Voltage: [62, 1], Present_Temperature: [63, 1], Status: [65, 1], Moving: [66, 1], Present_Current: [69, 2],
};
export const STS3215_MODEL = 777;

export function checksum(bytes) {
  let s = 0;
  for (const b of bytes) s += b;
  return ~s & 0xff;
}

export function packet(id, instr, params = []) {
  const body = [id, params.length + 2, instr, ...params];
  return Uint8Array.from([0xff, 0xff, ...body, checksum(body)]);
}

export function statusPacket(id, error, params = []) {
  const body = [id, params.length + 2, error, ...params];
  return Uint8Array.from([0xff, 0xff, ...body, checksum(body)]);
}

export const le16 = (v) => [v & 0xff, (v >> 8) & 0xff];

// Incremental parser: feed() bytes as they arrive, get complete frames back. Bad checksums are dropped and
// counted. The same parser reads instruction packets (simulator) and status packets (client).
export class FrameParser {
  constructor() { this.buf = []; this.badChecksum = 0; }
  feed(chunk) {
    for (const b of chunk) this.buf.push(b);
    const frames = [];
    for (;;) {
      let i = 0;
      while (i + 1 < this.buf.length && !(this.buf[i] === 0xff && this.buf[i + 1] === 0xff)) i++;
      if (i) this.buf.splice(0, i);
      if (this.buf.length < 6) break;
      // FF FF FF ... : a third FF is a stray header byte
      if (this.buf[2] === 0xff) { this.buf.shift(); continue; }
      const len = this.buf[3];
      const total = len + 4;
      if (this.buf.length < total) break;
      const f = this.buf.splice(0, total);
      if (checksum(f.slice(2, total - 1)) !== f[total - 1]) { this.badChecksum++; continue; }
      frames.push({ id: f[2], code: f[4], params: f.slice(5, total - 1) });
    }
    return frames;
  }
}
