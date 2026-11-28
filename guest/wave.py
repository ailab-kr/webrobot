"""A control loop for the SO-101: read all joints, write new goals, repeat (what a teleoperation or policy loop does).

The arm waves for a few seconds. Uses the Feetech SDK exactly as LeRobot's FeetechMotorsBus does
(sync read of Present_Position, sync write of Goal_Position). Usage: python3 wave.py [seconds] [port] [amplitude]
The amplitude is in servo steps around the middle position 2048 (4096 steps = 360 degrees). On a real arm that has
not been calibrated, keep it small (the page uses 150, about 13 degrees) and clear the space around the arm.
"""
import math
import sys
import time

import scservo_sdk as scs

SECONDS = float(sys.argv[1]) if len(sys.argv) > 1 else 5
PORT = sys.argv[2] if len(sys.argv) > 2 else "/dev/ttyACM0"
AMP = int(sys.argv[3]) if len(sys.argv) > 3 else 500
IDS = [1, 2, 3, 4, 5, 6]
NAMES = ["shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll", "gripper"]
TORQUE, GOAL, PRESENT = 40, 42, 56

port = scs.PortHandler(PORT)
pk = scs.PacketHandler(0)
port.openPort()
port.setBaudRate(1_000_000)
for i in IDS:
    pk.write1ByteTxRx(port, i, TORQUE, 1)

reader = scs.GroupSyncRead(port, pk, PRESENT, 2)
for i in IDS:
    reader.addParam(i)
writer = scs.GroupSyncWrite(port, pk, GOAL, 2)

t0, steps, misses = time.perf_counter(), 0, 0
while (t := time.perf_counter() - t0) < SECONDS:
    if reader.txRxPacket() != scs.COMM_SUCCESS:
        misses += 1
    pos = [reader.getData(i, PRESENT, 2) for i in IDS]
    writer.clearParam()
    for k, i in enumerate(IDS):
        amp = AMP if NAMES[k] != "gripper" else int(AMP * 0.6)
        g = int(2048 + amp * math.sin(2 * math.pi * 0.5 * t + k * 0.6))
        writer.addParam(i, [scs.SCS_LOBYTE(g), scs.SCS_HIBYTE(g)])
    writer.txPacket()
    steps += 1
    if steps % 20 == 0:
        print(f"t={t:4.1f}s  " + "  ".join(f"{n[:5]}={p:4d}" for n, p in zip(NAMES, pos)), flush=True)

print(f"loop: {steps} steps in {SECONDS:.0f} s = {steps / SECONDS:.1f} Hz, sync-read misses {misses}")
port.closePort()
