# Lesson 13: calibrate a real arm by hand, so its angles mean what the simulator's mean.
# A servo only knows steps (0..4095). Where "0 degrees" is, and which way is "+", depends on how the arm was put
# together. So we show the arm three things: the "L" pose (all joints 0), which way each joint turns for "+",
# and how far each joint can go. The result goes to ~/.webrobot/calibration.json; so101.py uses it from then on
# (each joint then moves inside the range recorded here, not only +-25 degrees from where it started).
# LeRobot calibrates its arms the same way (`lerobot-calibrate`).
import json
import os
import time

from so101 import CAL_PATH, FOLLOWER, JOINTS, LEADER, STEPS_PER_DEG, Arm, load_calibration

FAST = os.environ.get("CAL_FAST") == "1"       # the tests move a simulated arm quickly
STILL_S = 1.0 if FAST else 2.0                 # held still this long = "ready"
RANGE_S = 6.0 if FAST else 25.0
TIMEOUT_S = 40.0 if FAST else 60.0
EDGE_DEG = 20.0                                # the L pose is at least this far from both ends of lift and elbow
# which way is "+" for each joint (the simulator's convention: see so101.fk): what to ask the person to do
PLUS = {
    "shoulder_pan": "팔 전체를 (로봇이 볼 때) 왼쪽으로 30° 정도 돌리세요",
    "shoulder_lift": "위팔을 앞으로 30° 정도 숙이세요",
    "elbow_flex": "아래팔 끝을 아래로 30° 정도 내리세요",
    "wrist_flex": "그리퍼 끝을 아래로 30° 정도 숙이세요",
    "gripper": "그리퍼를 활짝 여세요",
}


def wait_still(arm, what):
    """Wait until the arm has been held still for STILL_S; return its steps."""
    print(what, flush=True)
    t_end = time.time() + TIMEOUT_S
    last, since = arm.read_steps(), time.time()
    while time.time() < t_end:
        time.sleep(0.1)
        now = arm.read_steps()
        if max(abs(now[n] - last[n]) for n in JOINTS) > 1.5 * STEPS_PER_DEG:
            last, since = now, time.time()
        elif time.time() - since >= STILL_S:
            return now
    raise SystemExit("시간이 지났어요. 처음부터 다시 실행해 주세요.")


def wait_moved(arm, name, ref):
    """Wait until `name` has moved more than 15 degrees from ref; return +1 or -1 (steps up or down)."""
    print(f"  {name}: {PLUS[name]}.", flush=True)
    t_end = time.time() + TIMEOUT_S
    while time.time() < t_end:
        d = arm.read_steps()[name] - ref[name]
        if abs(d) > 15 * STEPS_PER_DEG:
            print(f"    ✓ ({'+' if d > 0 else '-'} 방향)", flush=True)
            wait_still(arm, "    좋아요. 다시 L자 자세로 돌려 놓고 잠깐 멈추세요.")
            return 1 if d > 0 else -1
        time.sleep(0.05)
    raise SystemExit(f"{name}이(가) 움직이지 않았어요. 처음부터 다시 실행해 주세요.")


def calibrate(dev, role):
    print(f"\n========== {role} 팔 ({dev}) ==========", flush=True)
    arm = Arm(dev)
    if role == "팔로워":
        arm.torque_off()                     # the person moves it: no torque (hold it, it may sag)
        print("팔로워 팔의 힘을 껐어요. 팔이 처질 수 있으니 손으로 받쳐 주세요.")
    ref = wait_still(arm, "1) 기준 자세(L자): 위팔은 똑바로 위, 아래팔과 그리퍼는 앞으로 수평, "
                          "그리퍼는 닫고 손목 회전은 가운데. 이 자세로 2초 멈추세요.\n"
                          "   (팔을 접어 둔 보관 자세가 아니에요: 접혀 있으면 먼저 펴서 'ㄱ'자로 만드세요)")
    print("   ✓ 기준 자세를 기록했어요.")
    print("2) 방향: 관절마다 '+' 방향으로 움직였다가 돌아오세요.")
    sign = {n: wait_moved(arm, n, ref) for n in PLUS}
    sign["wrist_roll"] = 1
    print(f"3) 범위: {RANGE_S:.0f}초 동안 모든 관절을 끝에서 끝까지 천천히 움직이세요 (무리하게 밀지 마세요).", flush=True)
    lo, hi = dict(ref), dict(ref)
    t_end = time.time() + RANGE_S
    while time.time() < t_end:
        now = arm.read_steps()
        for n in JOINTS:
            lo[n], hi[n] = min(lo[n], now[n]), max(hi[n], now[n])
        time.sleep(0.05)
    cal = {n: {"zero": ref[n], "sign": sign[n], "min": lo[n], "max": hi[n]} for n in JOINTS}
    for n in JOINTS:
        span = (hi[n] - lo[n]) / STEPS_PER_DEG
        a = sign[n] * (lo[n] - ref[n]) / STEPS_PER_DEG
        b = sign[n] * (hi[n] - ref[n]) / STEPS_PER_DEG
        note = "   ! 범위가 좁아요: 이 관절을 더 크게 움직여 다시 해 보세요" if span < 30 and n != "wrist_roll" else ""
        print(f"   {n:14s} {min(a, b):+6.0f}° … {max(a, b):+6.0f}°{note}")
    arm.port.closePort()
    # In the L pose the upper arm and the forearm can turn a long way both ways. If "0" sits at one end of the range,
    # the reference was another pose (most often the folded rest pose, where both are against their stops).
    odd = [n for n in ("shoulder_lift", "elbow_flex")
           if min(ref[n] - lo[n], hi[n] - ref[n]) < EDGE_DEG * STEPS_PER_DEG]
    if odd:
        raise SystemExit(
            f"\n! 저장하지 않았어요: {', '.join(odd)}의 기준(0°)이 움직일 수 있는 범위의 끝에 붙어 있어요.\n"
            "  기준 자세가 L자가 아니었던 것 같아요. 팔을 접어 둔 자세는 기준 자세가 아니에요.\n"
            "  위팔을 똑바로 세우고, 아래팔과 그리퍼를 앞으로 수평으로 한 L자 자세에서 다시 시작해 주세요.\n"
            "  (3단계에서 관절을 양쪽 끝까지 움직이지 않았을 때도 이렇게 나와요.)")
    return cal


all_cal = load_calibration()
all_cal["follower"] = calibrate(FOLLOWER, "팔로워")
if os.path.exists(LEADER):
    all_cal["leader"] = calibrate(LEADER, "리더")
os.makedirs(os.path.dirname(CAL_PATH), exist_ok=True)
with open(CAL_PATH, "w") as f:
    json.dump(all_cal, f, indent=1)
print(f"\n보정 끝! {CAL_PATH} 에 저장했어요 ({', '.join(k for k in all_cal)}).")
print("이제 레슨 2로 각도를 읽어 보세요: L자 자세에서 모두 0° 근처가 나와야 해요.")
