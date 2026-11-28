# Lesson 7: teach by demonstration, then replay. This is how LeRobot collects data for imitation learning:
# a person moves the arm, the joint angles are recorded many times a second, and the recording is the dataset
# a policy (a neural network) learns from. Here we only replay it; learning it is the next step.
import json
import time

from so101 import JOINTS, Arm

SECONDS = 8
FILE = "demo.json"

arm = Arm()
print(f"녹화 {SECONDS}초: 토크가 꺼져 있습니다. 팔(시뮬레이터는 왼쪽 슬라이더)을 움직여 시범을 보이세요!")
for k in (3, 2, 1):
    print(f"  {k}...")
    time.sleep(0.7)
print("  ● 녹화 시작")
frames, t0 = [], time.perf_counter()
while (t := time.perf_counter() - t0) < SECONDS:
    q = arm.read()
    frames.append({"t": round(t, 3), **{n: round(q[n], 2) for n in JOINTS}})
    if len(frames) % 15 == 0:
        print(f"  {t:4.1f}s  pan {q['shoulder_pan']:+6.1f}°  lift {q['shoulder_lift']:+6.1f}°  elbow {q['elbow_flex']:+6.1f}°")
arm.port.closePort()

with open(FILE, "w") as f:
    json.dump(frames, f)
print(f"  ■ 녹화 끝: {len(frames)}프레임 ({len(frames) / SECONDS:.0f} fps) → {FILE}")
print("  데이터 예시:", json.dumps(frames[len(frames) // 2]))

moved = max(abs(fr[n] - frames[0][n]) for fr in frames for n in JOINTS)
if moved < 2:
    print("\n팔이 거의 움직이지 않았습니다. 다시 실행해서 슬라이더를 움직여 보세요.")
else:
    print("\n▶ 재생: 로봇이 방금 시범을 따라 합니다")
    with Arm() as arm:
        arm.move_to({n: frames[0][n] for n in JOINTS}, seconds=1.5)
        start = time.perf_counter()
        for fr in frames[1:]:
            wait = fr["t"] - (time.perf_counter() - start)
            if wait > 0:
                time.sleep(wait)
            arm.move_to({n: fr[n] for n in JOINTS}, seconds=0.0)
    print("재생 끝. 이런 시범을 수십 번 모으면, AI가 스스로 같은 일을 하도록 학습시킬 수 있습니다.")
