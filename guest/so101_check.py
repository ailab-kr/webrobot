"""Check an SO-101 arm on a serial port with the Feetech SDK, the way LeRobot's FeetechMotorsBus uses it.

Runs on any Linux: inside unkernel the port is the bridge's /dev/ttyACM0, on a real PC the arm's USB adapter.
Prints one JSON object: the servos found, a move, and the rate of a 6-servo sync-read loop.
"""
import json
import sys
import time

import scservo_sdk as scs

PORT = sys.argv[1] if len(sys.argv) > 1 else "/dev/ttyACM0"
IDS = [1, 2, 3, 4, 5, 6]
ADDR_TORQUE, ADDR_GOAL, ADDR_PRESENT = 40, 42, 56

port = scs.PortHandler(PORT)
packet = scs.PacketHandler(0)          # protocol 0: STS series, little-endian (LeRobot's choice for the STS3215)
assert port.openPort(), f"cannot open {PORT}"
port.setBaudRate(1_000_000)
out = {"port": PORT}

models = {}
for i in IDS:
    model, comm, err = packet.ping(port, i)
    if comm == scs.COMM_SUCCESS:
        models[i] = model
out["found"] = models

for i in models:
    packet.write1ByteTxRx(port, i, ADDR_TORQUE, 1)

reader = scs.GroupSyncRead(port, packet, ADDR_PRESENT, 2)
for i in models:
    reader.addParam(i)


def positions():
    if reader.txRxPacket() != scs.COMM_SUCCESS:
        return None
    return [reader.getData(i, ADDR_PRESENT, 2) for i in models]


out["before"] = positions()
writer = scs.GroupSyncWrite(port, packet, ADDR_GOAL, 2)
goals = {i: 2048 + 300 * (1 if i % 2 else -1) for i in models}
for i, g in goals.items():
    writer.addParam(i, [scs.SCS_LOBYTE(g), scs.SCS_HIBYTE(g)])
writer.txPacket()
time.sleep(0.5)
out["after"] = positions()
out["goals"] = list(goals.values())

n, ok, t0 = 100, 0, time.perf_counter()
for _ in range(n):
    ok += positions() is not None
dt = time.perf_counter() - t0
out["sync_read_loop_hz"] = round(n / dt, 1)
out["sync_read_ok"] = f"{ok}/{n}"
port.closePort()
print(json.dumps(out))
