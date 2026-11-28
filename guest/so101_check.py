"""Check an SO-101 arm on a serial port with the Feetech SDK, the way LeRobot's FeetechMotorsBus uses it.

Runs on any Linux: inside unkernel the port is the bridge's /dev/ttyACM0, on a real PC the arm's USB adapter.
Usage: python3 so101_check.py [port] [move]
Prints one JSON object: the servos found, their positions, and the rate of a 6-servo sync-read loop.

By default nothing moves and torque is not touched: the program only pings and reads. With `move` (servo steps,
4096 = 360 degrees) each servo goes that far from where it is now, alternating direction, inside its own position
limits and with an acceleration limit; then it returns to where it was and torque is released. Use `move` with the
simulator, or on a real arm only with the space around it clear.
"""
import json
import sys
import time

import scservo_sdk as scs

PORT = sys.argv[1] if len(sys.argv) > 1 else "/dev/ttyACM0"
MOVE = int(sys.argv[2]) if len(sys.argv) > 2 else 0
IDS = [1, 2, 3, 4, 5, 6]
ADDR_MIN, ADDR_MAX, ADDR_TORQUE, ADDR_ACCEL, ADDR_GOAL, ADDR_PRESENT = 9, 11, 40, 41, 42, 56
ACCEL_LIMIT = 50                        # unit 100 steps/s^2

port = scs.PortHandler(PORT)
packet = scs.PacketHandler(0)          # protocol 0: STS series, little-endian (LeRobot's choice for the STS3215)
assert port.openPort(), f"cannot open {PORT}"
port.setBaudRate(1_000_000)
out = {"port": PORT, "moved": False}

models = {}
for i in IDS:
    model, comm, err = packet.ping(port, i)
    if comm == scs.COMM_SUCCESS:
        models[i] = model
out["found"] = models

reader = scs.GroupSyncRead(port, packet, ADDR_PRESENT, 2)
for i in models:
    reader.addParam(i)
writer = scs.GroupSyncWrite(port, packet, ADDR_GOAL, 2)


def positions():
    if reader.txRxPacket() != scs.COMM_SUCCESS:
        return None
    return [reader.getData(i, ADDR_PRESENT, 2) for i in models]


def write_goals(goals):
    writer.clearParam()
    for i, g in goals.items():
        writer.addParam(i, [scs.SCS_LOBYTE(g), scs.SCS_HIBYTE(g)])
    writer.txPacket()


before = positions()
out["before"] = before
out["after"] = before
out["goals"] = None

if MOVE and models and before is not None:
    start = dict(zip(models, before))
    goals, old_accel = {}, {}
    for i in models:
        lo, c1, _ = packet.read2ByteTxRx(port, i, ADDR_MIN)
        hi, c2, _ = packet.read2ByteTxRx(port, i, ADDR_MAX)
        if c1 != scs.COMM_SUCCESS or c2 != scs.COMM_SUCCESS or hi <= lo:
            lo, hi = 0, 4095
        goals[i] = max(lo, min(hi, start[i] + MOVE * (1 if i % 2 else -1)))
    try:
        for i in models:
            v, c, _ = packet.read1ByteTxRx(port, i, ADDR_ACCEL)
            if c == scs.COMM_SUCCESS:
                old_accel[i] = v
            packet.write1ByteTxRx(port, i, ADDR_ACCEL, ACCEL_LIMIT)
        write_goals(start)              # goal = present pose before torque comes on: no jump
        for i in models:
            packet.write1ByteTxRx(port, i, ADDR_TORQUE, 1)
        write_goals(goals)
        time.sleep(0.5)
        out["after"] = positions()
        out["goals"] = list(goals.values())
        out["moved"] = True
    finally:
        write_goals(start)              # back to where the arm rested, then release
        time.sleep(0.5)
        for i in models:
            packet.write1ByteTxRx(port, i, ADDR_TORQUE, 0)
            if i in old_accel:
                packet.write1ByteTxRx(port, i, ADDR_ACCEL, old_accel[i])

n, ok, t0 = 100, 0, time.perf_counter()
for _ in range(n):
    ok += positions() is not None
dt = time.perf_counter() - t0
out["sync_read_loop_hz"] = round(n / dt, 1)
out["sync_read_ok"] = f"{ok}/{n}"
port.closePort()
print(json.dumps(out))
