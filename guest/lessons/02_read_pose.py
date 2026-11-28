# Lesson 2: read the arm's pose, live.
# Torque stays off, so the arm can be moved by hand (in the simulator: drag the joint sliders on the left)
# while the numbers follow. Servo steps (0..4095) become degrees: (steps - 2048) * 360 / 4096.
import time

from so101 import JOINTS, Arm, bar

SECONDS = 8

arm = Arm()
print(f"{SECONDS}초 동안 관절 각도를 읽습니다. 팔(시뮬레이터는 왼쪽 슬라이더)을 움직여 보세요.\n")
t0 = time.perf_counter()
reads = 0
while time.perf_counter() - t0 < SECONDS:
    q = arm.read()
    reads += 1
    if reads % 6 == 1:                       # print a few times a second; read as fast as we can
        print(f"t={time.perf_counter() - t0:4.1f}s  " +
              "  ".join(f"{n.split('_')[-1][:5]:>5s} {q[n]:+6.1f}°" for n in JOINTS[:4]))
        print("         " + "  ".join(bar(q[n], 13) for n in JOINTS[:4]))
arm.port.closePort()
print(f"\n{reads}번 읽음 = 초당 {reads / SECONDS:.0f}번. 로봇 학습 데이터는 이런 '관절 값의 연속'입니다.")
