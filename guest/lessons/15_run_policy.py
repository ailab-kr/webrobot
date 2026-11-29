# Lesson 15: run what the robot learned from your demonstrations (imitation learning, step 3 of 3).
# The GPU learned a policy: "at this pose, this far into the motion, aim here next". It runs here with numpy,
# 10 times a second, and looks at where the arm really is each time, so it pulls the arm back onto the path.
# Set WHICH = "untrained" to run the same network before learning, and compare.
import os
import time

import numpy as np

from policy import demos, load
from so101 import JOINTS, Arm

TASK = os.environ.get("TASK", "demo")
WHICH = os.environ.get("WHICH", "trained")       # "trained" or "untrained"
SPEED = 1.0                                      # 0.5 = half speed

pol = load(TASK, untrained=(WHICH == "untrained"))
m = pol.meta
if WHICH == "untrained":
    print(f"정책 '{m.get('name', TASK)}' (학습 전): 같은 신경망, 아직 아무것도 배우지 않은 상태")
else:
    print(f"정책 '{m.get('name', TASK)}' (학습 후): 시범 {m.get('episodes', '?')}개, "
          f"{m.get('device', '?')}에서 {m.get('seconds', '?')}초 학습, 학습 오차 {m.get('final_loss_deg2', '?')}°²")
shown = demos(TASK)
ref = None
if shown:                                         # the average demonstration, to measure against
    n = min(len(d["states"]) for d in shown)
    ref = np.mean([np.asarray(d["states"][:n]) for d in shown], axis=0)

hz, n = pol.hz * SPEED, pol.steps
visited = []
with Arm() as arm:
    start = pol.act(arm.read(), 0.0)
    print("시작 자세로 갑니다...")
    arm.move_to(start, seconds=1.5)
    print(f"▶ 실행 ({n / hz:.1f}초)")
    t0 = time.perf_counter()
    try:
        for k in range(n):
            now = arm.read()
            visited.append([now[j] for j in JOINTS])
            goal = pol.act(now, k / max(1, n - 1))
            arm.goal = goal
            arm._write(goal)
            time.sleep(max(0.0, t0 + (k + 1) / hz - time.perf_counter()))
    except KeyboardInterrupt:
        print("■ 멈췄어요.")

if ref is not None and visited:
    v = np.asarray(visited)
    k = min(len(v), len(ref))
    err = float(np.mean(np.abs(v[1:k] - ref[1:k])))
    print(f"\n시범(평균)과의 차이: 관절마다 평균 {err:.1f}°" + ("  ✓ 잘 따라 했어요!" if err < 6 else ""))
    print("WHICH를 'untrained'로 바꿔 학습 전과 비교해 보세요." if WHICH != "untrained" else "WHICH를 'trained'로 돌려 학습 후와 비교해 보세요.")
