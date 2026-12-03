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
EXTRA_S = 5.0 if FAST else 60.0                # step 3 goes on this much longer while lift or elbow lacks a side
KEY_JOINTS = ("shoulder_lift", "elbow_flex")
MIN_SPAN_DEG = 15.0                            # every joint must have moved at least this far end to end


def narrow(lo, hi):
    """Joints whose recorded range is too small to move in (a joint not swept in step 3)."""
    return [n for n in JOINTS if (hi[n] - lo[n]) / STEPS_PER_DEG < MIN_SPAN_DEG]


def both_sides(n, ref, lo, hi):
    return min(ref[n] - lo[n], hi[n] - ref[n]) >= EDGE_DEG * STEPS_PER_DEG


def side_text(n, ref, lo, hi, sign):
    """'shoulder_lift +쪽 35° ✓ -쪽 4° ✗': how far joint n went each way from the reference (our "+" way)."""
    up, down = (hi[n] - ref[n]) / STEPS_PER_DEG, (ref[n] - lo[n]) / STEPS_PER_DEG
    plus, minus = (up, down) if sign[n] > 0 else (down, up)
    mark = lambda d: "✓" if d >= EDGE_DEG else "✗"
    return f"{n} +쪽 {plus:.0f}° {mark(plus)} -쪽 {minus:.0f}° {mark(minus)}"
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
    print(f"3) 범위: {RANGE_S:.0f}초 동안 모든 관절을 끝에서 끝까지 천천히 움직이세요 (무리하게 밀지 마세요).\n"
          f"   위팔(shoulder_lift)과 아래팔(elbow_flex)은 L자에서 양쪽으로 {EDGE_DEG:.0f}° 넘게 가야 해요: "
          "아래 줄에서 '+쪽'과 '-쪽'이 모두 ✓가 될 때까지 시간이 늘어나요.", flush=True)
    lo, hi = dict(ref), dict(ref)
    prev, wrapped = dict(ref), set()
    t0 = time.time()
    t_end, t_max, t_show = t0 + RANGE_S, t0 + RANGE_S + EXTRA_S, t0 + 2
    while True:
        now = arm.read_steps()
        for n in JOINTS:
            if abs(now[n] - prev[n]) > 3000:          # 4095 -> 0 in one step: the range crosses the servo's wrap
                wrapped.add(n)
            prev[n] = now[n]
            lo[n], hi[n] = min(lo[n], now[n]), max(hi[n], now[n])
        short = [n for n in KEY_JOINTS if not both_sides(n, ref, lo, hi)] + narrow(lo, hi)
        t = time.time()
        if t >= t_show:                              # how far lift and elbow have gone each way, every 2 s
            t_show = t + 2
            few = narrow(lo, hi)
            print("   " + "   ".join(side_text(n, ref, lo, hi, sign) for n in KEY_JOINTS)
                  + (f"   · 더 움직일 관절: {', '.join(few)}" if few else "")
                  + (f"   ({max(0, t_end - t):.0f}초 남음)" if t < t_end else "   (시간을 늘렸어요: 남은 쪽을 움직이세요)"), flush=True)
        if (t >= t_end and not short) or t >= t_max or wrapped:
            break
        time.sleep(0.05)
    cal = {n: {"zero": ref[n], "sign": sign[n], "min": lo[n], "max": hi[n]} for n in JOINTS}
    for n in JOINTS:
        span = (hi[n] - lo[n]) / STEPS_PER_DEG
        a = sign[n] * (lo[n] - ref[n]) / STEPS_PER_DEG
        b = sign[n] * (hi[n] - ref[n]) / STEPS_PER_DEG
        note = "   ! 범위가 좁아요: 이 관절을 더 크게 움직여 다시 해 보세요" if span < 30 and n != "wrist_roll" else ""
        print(f"   {n:14s} {min(a, b):+6.0f}° … {max(a, b):+6.0f}°{note}")
    arm.port.closePort()
    if wrapped:
        # The servo counts 0..4095 per turn; this joint's range runs across 4095 -> 0, so its steps jump and no
        # range in steps can describe it. That comes from the motor's Homing_Offset (an earlier calibration with
        # another tool, made in another pose), not from this wizard.
        raise SystemExit(
            f"\n! 저장하지 않았어요: {', '.join(sorted(wrapped))}의 위치 값이 움직이는 도중 4095에서 0으로 넘어갔어요.\n"
            "  모터에 저장된 원점(Homing_Offset, 예전에 LeRobot 등으로 보정할 때 저장됨)이 이 관절의 범위 한가운데가 아니라서 생기는 일이에요.\n"
            "  이 결과를 그대로 복사해 보내 주세요. 모터의 원점을 L자 자세에 맞추는 방법을 안내해 드릴게요.")
    # In the L pose the upper arm and the forearm can turn a long way both ways. If "0" sits at one end of the range,
    # the reference was another pose (most often the folded rest pose, where both are against their stops).
    few = narrow(lo, hi)
    if few:
        raise SystemExit(
            f"\n! 저장하지 않았어요: {', '.join(few)}의 범위가 {MIN_SPAN_DEG:.0f}°보다 좁아요 "
            f"({', '.join(f'{n} {(hi[n] - lo[n]) / STEPS_PER_DEG:.0f}°' for n in few)}).\n"
            "  이대로 저장하면 그 관절은 거의 움직이지 못해요. 3단계에서 그 관절을 끝에서 끝까지 움직여 주세요\n"
            "  (그리퍼는 활짝 열었다 닫고, 손목 회전은 양쪽으로 돌리세요).")
    odd = [n for n in KEY_JOINTS if not both_sides(n, ref, lo, hi)]
    if odd:
        raise SystemExit(
            f"\n! 저장하지 않았어요: {', '.join(odd)}이(가) 기준(0°)에서 한쪽으로 {EDGE_DEG:.0f}° 넘게 움직이지 않았어요.\n"
            "  " + "   ".join(side_text(n, ref, lo, hi, sign) for n in odd) + "\n"
            "  - 3단계에서 ✗인 쪽으로 관절을 끝까지 움직였나요? 이번에는 아래 줄의 ✓를 보면서 움직여 보세요.\n"
            "  - 그쪽으로 전혀 갈 수 없다면 기준 자세가 L자가 아니었던 거예요 (팔을 접어 둔 보관 자세는 기준 자세가 아니에요).\n"
            "    위팔을 똑바로 세우고, 아래팔과 그리퍼를 앞으로 수평으로 한 L자 자세에서 다시 시작해 주세요.")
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
