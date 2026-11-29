# Lesson 8: the same arm with LeRobot, Hugging Face's open-source robot learning library.
# SerialMotorsBus is the class LeRobot's SO-101 follower uses for its motors; the motor table below is LeRobot's.
# From here, LeRobot adds calibration, teleoperation, dataset recording and AI policies. Read-only: nothing moves.
import time

from lerobot.motors import Motor, MotorNormMode, SerialMotorsBus

body = MotorNormMode.RANGE_M100_100
bus = SerialMotorsBus("/dev/ttyACM0", {
    "shoulder_pan": Motor(1, "sts3215", body),
    "shoulder_lift": Motor(2, "sts3215", body),
    "elbow_flex": Motor(3, "sts3215", body),
    "wrist_flex": Motor(4, "sts3215", body),
    "wrist_roll": Motor(5, "sts3215", body),
    "gripper": Motor(6, "sts3215", MotorNormMode.RANGE_0_100),
})

t0 = time.perf_counter()
bus.connect()                     # handshake: every motor must answer with the STS3215 model number
print(f"LeRobot 연결: 모터 {len(bus.motors)}개, {time.perf_counter() - t0:.2f}초")
try:
    n, t0 = 20, time.perf_counter()
    for _ in range(n):
        # raw steps (normalising needs calibration); num_retry: on a real USB bus a reply is lost now and then
        pos = bus.sync_read("Present_Position", normalize=False, num_retry=3)
    hz = n / (time.perf_counter() - t0)
    for name, steps in pos.items():
        print(f"  {name:14s} {steps:5d} 스텝 = {(steps - 2048) * 360 / 4096:+7.1f}°")
    print(f"LEROBOT_OK sync_read {n}/{n} at {hz:.1f} Hz")
finally:
    bus.disconnect(disable_torque=False)
print("\n다음 단계(실제 수업): lerobot-calibrate → lerobot-teleoperate → lerobot-record → 정책 학습")
