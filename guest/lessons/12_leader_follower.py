# Lesson 12: teleoperation. Move the leader arm by hand; the follower copies it, 30 times a second.
# This is how LeRobot records demonstrations for imitation learning: a person drives the leader, the follower does
# the work, and (pose, camera) pairs are saved. Here the follower copies the leader's *change* from where both
# started, because the two arms are not calibrated to each other yet (that is LeRobot's calibration step).
import os
import sys
import time

from so101 import JOINTS, LEADER, Arm, Leader, bar

SECONDS = int(os.environ.get("TELEOP_SECONDS", 30))
HZ = 30
SCALE = 1.0          # 0.5: the follower moves half as far as your hand

if not os.path.exists(LEADER):
    print("리더 팔이 연결되지 않았어요.")
    if os.environ.get("WEBROBOT_REAL") == "1":
        print("위쪽 '🦾 리더 팔 연결'을 눌러 두 번째 팔을 연결한 뒤 다시 실행하세요.")
    else:
        print("시뮬레이터에는 리더 팔이 없어서 이 레슨을 건너뜁니다. 실제 두 팔: 위쪽에서 '실제 SO-101 · 리더 + 팔로워'로 시작하세요.")
    sys.exit(0)

with Leader() as leader, Arm() as follower:
    l0 = {n: leader.deg(n, s) for n, s in leader.home.items()}
    f0 = dict(follower.goal)
    absolute = bool(leader.cal and follower.cal)     # both calibrated: the same angle, not just the same change
    if absolute:
        print("두 팔 모두 보정돼 있어요: 팔로워가 리더와 같은 각도로 움직입니다.")
        print("처음엔 팔로워가 리더 자세로 천천히 옮겨 갑니다.")
        follower.move_to({n: l0[n] for n in JOINTS}, seconds=2.0)
        f0 = dict(l0)
    else:
        print("보정 전이라 팔로워는 리더의 '움직인 만큼'을 따라 합니다 (13 로봇 보정을 하면 같은 각도로).")
    print(f"{SECONDS}초 동안 리더 팔을 손으로 움직여 보세요. 팔로워가 따라 합니다.")
    t0 = time.perf_counter()
    k, misses = 0, 0
    try:
        while time.perf_counter() - t0 < SECONDS:
            try:
                now = leader.read()
            except RuntimeError:
                misses += 1              # a lost reply: skip this beat
                continue
            goal = {n: f0[n] + SCALE * (now[n] - l0[n]) for n in JOINTS}
            follower.goal = goal
            follower._write(goal)        # straight to the servos: the follower's own speed limit smooths it
            k += 1
            if k % HZ == 0:
                print("  ".join(f"{n[:5]} {bar(goal[n] - f0[n], 11, 45)}" for n in JOINTS[:4]))
            time.sleep(max(0.0, t0 + k / HZ - time.perf_counter()))
    except KeyboardInterrupt:            # ■ 정지: leave the loop; the with blocks still take the follower home
        print("■ 멈췄어요.")
    print(f"끝: {k}번 따라 했어요 (읽기 실패 {misses}번). 팔로워는 처음 자세로 돌아갑니다.")
