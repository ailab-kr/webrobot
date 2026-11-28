"""Read the SO-101 with LeRobot's own motor bus (lerobot.motors.SerialMotorsBus), read-only.

This is the same class LeRobot's SO-101 follower uses, with the same motor table. It talks to /dev/ttyACM0,
which in WebRobot is the arm on the browser's Web Serial port (or the simulator).

    python3 lerobot_bus.py [port] [reads]

Raw positions only (0..4095, 2048 = middle): calibration is a separate LeRobot step (lerobot-calibrate).
"""
import sys
import time

from lerobot.motors import Motor, MotorNormMode, SerialMotorsBus

PORT = sys.argv[1] if len(sys.argv) > 1 else "/dev/ttyACM0"
READS = int(sys.argv[2]) if len(sys.argv) > 2 else 20

body = MotorNormMode.RANGE_M100_100
bus = SerialMotorsBus(PORT, {
    "shoulder_pan": Motor(1, "sts3215", body),
    "shoulder_lift": Motor(2, "sts3215", body),
    "elbow_flex": Motor(3, "sts3215", body),
    "wrist_flex": Motor(4, "sts3215", body),
    "wrist_roll": Motor(5, "sts3215", body),
    "gripper": Motor(6, "sts3215", MotorNormMode.RANGE_0_100),
})

t0 = time.perf_counter()
bus.connect()   # handshake: every motor answers with the STS3215 model number
print(f"connected to {PORT}: 6 motors in {time.perf_counter() - t0:.2f} s")
try:
    ok = 0
    t0 = time.perf_counter()
    for i in range(READS):
        try:
            pos = bus.sync_read("Present_Position", normalize=False)
            ok += 1
        except Exception as e:  # a missed reply: count it, keep going
            print("miss:", e)
    dt = time.perf_counter() - t0
    print("positions:", " ".join(f"{k}={v}" for k, v in pos.items()))
    print(f"LEROBOT_OK sync_read {ok}/{READS} at {ok / dt:.1f} Hz")
finally:
    bus.disconnect(disable_torque=False)   # read-only: leave the torque as it was
