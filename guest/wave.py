"""A control loop for the SO-101: read all joints, write new goals, repeat (what a teleoperation or policy loop does).

The arm waves for a few seconds. Uses the Feetech SDK exactly as LeRobot's FeetechMotorsBus does
(sync read of Present_Position, sync write of Goal_Position). Usage: python3 wave.py [seconds] [port] [amplitude]

The amplitude is in servo steps (4096 steps = 360 degrees) around the pose the arm is in when the program starts,
not around a fixed position: an arm that was resting folded stays near that pose. For each joint the amplitude is
cut so that the goal stays inside the servo's own position limits. The motion starts from zero and grows over the
first second, the servos get an acceleration limit, and at the end the arm goes back to its starting pose before
torque is released. On a real arm keep the amplitude small (the page uses 150, about 13 degrees) and clear the
space around the arm. Nothing is written if the joints cannot be read first.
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
MIN_LIMIT, MAX_LIMIT, TORQUE, ACCEL, GOAL, PRESENT = 9, 11, 40, 41, 42, 56
ACCEL_LIMIT = 50          # unit 100 steps/s^2: 5000 steps/s^2, gentle for a 12 V STS3215
RAMP_S = 1.0

port = scs.PortHandler(PORT)
pk = scs.PacketHandler(0)
port.openPort()
port.setBaudRate(1_000_000)

reader = scs.GroupSyncRead(port, pk, PRESENT, 2)
for i in IDS:
    reader.addParam(i)
writer = scs.GroupSyncWrite(port, pk, GOAL, 2)


def read_positions(tries=5):
    for _ in range(tries):
        if reader.txRxPacket() == scs.COMM_SUCCESS and all(reader.isAvailable(i, PRESENT, 2) for i in IDS):
            return [reader.getData(i, PRESENT, 2) for i in IDS]
    return None


def write_goals(goals):
    writer.clearParam()
    for i, g in zip(IDS, goals):
        writer.addParam(i, [scs.SCS_LOBYTE(g), scs.SCS_HIBYTE(g)])
    writer.txPacket()


start = read_positions()
if start is None:
    port.closePort()
    sys.exit("wave: could not read the six joints; nothing was written and torque was not changed")

# per joint: how far it may swing without leaving the servo's limits (0 if it rests at a limit)
amps = []
for k, i in enumerate(IDS):
    lo, c1, _ = pk.read2ByteTxRx(port, i, MIN_LIMIT)
    hi, c2, _ = pk.read2ByteTxRx(port, i, MAX_LIMIT)
    if c1 != scs.COMM_SUCCESS or c2 != scs.COMM_SUCCESS or hi <= lo:
        lo, hi = 0, 4095
    want = AMP if NAMES[k] != "gripper" else int(AMP * 0.6)
    amps.append(max(0, min(want, start[k] - lo, hi - start[k])))

old_accel = {}
steps = misses = 0
try:
    for i in IDS:
        v, c, _ = pk.read1ByteTxRx(port, i, ACCEL)
        if c == scs.COMM_SUCCESS:
            old_accel[i] = v
        pk.write1ByteTxRx(port, i, ACCEL, ACCEL_LIMIT)
    write_goals(start)                      # the goal is the present pose before torque comes on: no jump
    for i in IDS:
        pk.write1ByteTxRx(port, i, TORQUE, 1)

    t0 = time.perf_counter()
    while (t := time.perf_counter() - t0) < SECONDS:
        if reader.txRxPacket() != scs.COMM_SUCCESS:
            misses += 1
        pos = [reader.getData(i, PRESENT, 2) for i in IDS]
        grow = min(1.0, t / RAMP_S)
        write_goals([int(start[k] + amps[k] * grow * math.sin(2 * math.pi * 0.5 * t + k * 0.6)) for k in range(len(IDS))])
        steps += 1
        if steps % 20 == 0:
            print(f"t={t:4.1f}s  " + "  ".join(f"{n[:5]}={p:4d}" for n, p in zip(NAMES, pos)), flush=True)
finally:
    # back to the pose the arm rested in, then release: it was stable there without torque
    write_goals(start)
    time.sleep(0.6)
    for i in IDS:
        pk.write1ByteTxRx(port, i, TORQUE, 0)
        if i in old_accel:
            pk.write1ByteTxRx(port, i, ACCEL, old_accel[i])
    port.closePort()

print(f"loop: {steps} steps in {SECONDS:.0f} s = {steps / SECONDS:.1f} Hz, sync-read misses {misses}")
