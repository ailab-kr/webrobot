// Step 1: the Feetech protocol and the simulated SO-101, without any Linux.
import test from "node:test";
import assert from "node:assert/strict";
import { checksum, packet, FrameParser, INST } from "../src/feetech.mjs";
import { SimSerialPort } from "../src/so101-sim.mjs";
import { FeetechBus } from "../src/bus-client.mjs";

test("checksum and packet match the Feetech reference example", () => {
  // Reference: ping ID 1 -> FF FF 01 02 01 FB
  assert.deepEqual([...packet(1, INST.PING)], [0xff, 0xff, 0x01, 0x02, 0x01, 0xfb]);
  assert.equal(checksum([0x01, 0x02, 0x01]), 0xfb);
});

test("parser resynchronises after garbage and drops bad checksums", () => {
  const p = new FrameParser();
  const good = packet(3, INST.PING);
  const bad = Uint8Array.from(good); bad[5] ^= 1;
  const frames = p.feed(Uint8Array.from([0x12, 0xff, ...bad, 0x00, ...good.slice(0, 3)]));
  assert.equal(frames.length, 0);
  assert.equal(p.feed(good.slice(3)).length, 1);
  assert.equal(p.badChecksum, 1);
});

test("simulated SO-101: scan, model number, torque, move, sync read/write", async () => {
  const port = new SimSerialPort(); await port.open();
  const bus = new FeetechBus(port); await bus.start();
  try {
    assert.deepEqual(await bus.scan(), [1, 2, 3, 4, 5, 6]);
    assert.equal(await bus.read(1, "Model_Number"), 777);
    assert.deepEqual(await bus.syncRead([1, 2, 3, 4, 5, 6], "Present_Position"), [2048, 2048, 2048, 2048, 2048, 2048]);
    await bus.syncWrite("Torque_Enable", [1, 2, 3, 4, 5, 6].map((id) => [id, 1]));
    await bus.syncWrite("Goal_Position", [[1, 2548], [6, 1548]]);
    await new Promise((r) => setTimeout(r, 400));   // 500 steps at ~2000 steps/s
    const pos = await bus.syncRead([1, 6], "Present_Position");
    assert.deepEqual(pos, [2548, 1548]);
    assert.equal(await bus.ping(9), false);           // no servo 9
  } finally { await bus.stop(); await port.close(); }
});

test("loop rate of a 6-servo sync read on the simulator (1 ms latency)", async () => {
  const port = new SimSerialPort({ latencyMs: 1 }); await port.open();
  const bus = new FeetechBus(port); await bus.start();
  const n = 100, t0 = performance.now();
  for (let i = 0; i < n; i++) await bus.syncRead([1, 2, 3, 4, 5, 6], "Present_Position");
  const hz = n / ((performance.now() - t0) / 1000);
  console.log(`  direct sync-read loop: ${hz.toFixed(0)} Hz`);
  assert.ok(hz > 30);
  await bus.stop(); await port.close();
});
