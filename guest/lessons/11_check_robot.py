# Lesson 11: check the robot. For each connected arm (/dev/ttyACM0 = follower, /dev/ttyACM1 = leader) it finds the
# motors, reads voltage and temperature and the settings that can stop a motor, times 100 reads, opens the
# follower's shoulder 10 degrees each way and back (the only move), and asks you to move the arm by hand so you can see which
# USB port is which arm. Copy the report at the end when you ask for help.
import os
import time

import scservo_sdk as scs
from so101 import FOLLOWER, LEADER, JOINTS, PRESENT, signed, to_deg, unsigned

VOLTAGE, TEMPERATURE = 62, 63          # STS3215 memory: present voltage (0.1 V), temperature (deg C)
MAX_TORQUE, MODE, TORQUE, TORQUE_LIMIT, GOAL = 16, 33, 40, 48, 42
ERRORS = {1: "전압 이상 (전원 어댑터 확인)", 2: "각도 센서 이상", 4: "과열", 8: "과전류", 32: "과부하"}
report = []


REGS = [("응답지연", 7, 1), ("응답", 8, 1), ("방향", 18, 1), ("불감CW", 26, 1), ("불감CCW", 27, 1), ("D", 22, 1),
        ("I", 23, 1), ("모드", 33, 1), ("토크", 40, 1), ("P", 21, 1), ("최대토크", 16, 2), ("토크제한", 48, 2), ("가속", 41, 1),
        ("목표시간", 44, 2), ("목표속도", 46, 2), ("최소", 9, 2), ("최대", 11, 2), ("오프셋", 31, 2), ("목표", 42, 2),
        ("현재", 56, 2)]


def dump(port, pk, ids):
    """The registers that decide whether a motor follows a goal, one row per motor (for asking for help)."""
    print("레지스터: " + " ".join(f"{n:>5}" for n, _, _ in REGS))
    for i in ids:
        row = []
        for _, addr, size in REGS:
            v, c, _ = (pk.read1ByteTxRx if size == 1 else pk.read2ByteTxRx)(port, i, addr)
            row.append(f"{v:>5}" if c == scs.COMM_SUCCESS else "    ?")
        print(f"   ID {i}:  " + " ".join(row))


LOAD = 60


def nudge(port, pk, i, sync, steps=114):
    """Turn motor i on and ask it to go about 10 degrees one way, back, the other way and back (one motor's write,
    or a sync write like the lessons use). Prints where it was and how hard it pushed every 0.2 s, and says
    whether it got to each goal."""
    def goal(v):
        if sync:
            w = scs.GroupSyncWrite(port, pk, GOAL, 2)
            u = unsigned(v)
            w.addParam(i, [scs.SCS_LOBYTE(u), scs.SCS_HIBYTE(u)])
            w.txPacket()
        else:
            pk.write2ByteTxRx(port, i, GOAL, unsigned(v))

    def load():
        v, c, _ = pk.read2ByteTxRx(port, i, LOAD)        # 0.1 % of full torque; bit 10 is the direction
        return ((-1 if v & 0x400 else 1) * (v & 0x3FF) // 10) if c == scs.COMM_SUCCESS else None

    how = "동시 쓰기(레슨 방식)" if sync else "모터 하나에 쓰기"
    p0, c, _ = pk.read2ByteTxRx(port, i, PRESENT)
    if c != scs.COMM_SUCCESS:
        print(f"  {how}: ! 위치를 읽지 못했어요")
        return False
    p0 = signed(p0)
    print(f"  {how}  (위치 · 힘%, 0.2초마다)")
    goal(p0)                                             # goal = here first: no jump when torque comes on
    _, err = pk.write1ByteTxRx(port, i, TORQUE, 1)
    reached, errs = [], err or 0
    for target in (p0 + steps, p0, p0 - steps, p0):
        goal(target)
        trace = []
        for _ in range(7):
            time.sleep(0.2)
            p, _, e = pk.read2ByteTxRx(port, i, PRESENT)
            p = signed(p)
            errs |= e or 0
            trace.append(f"{p}·{load()}")
        g, _, _ = pk.read2ByteTxRx(port, i, GOAL)
        ok = abs(p - target) <= 23                       # within 2 degrees
        reached.append(ok)
        print(f"    목표 {target} (모터가 받은 목표 {g}): " + " ".join(trace) + ("  도착" if ok else "  ! 못 감"))
    pk.write1ByteTxRx(port, i, TORQUE, 0)
    bits = [txt for bit, txt in ERRORS.items() if errs & bit]
    if bits:
        print("  ! 모터가 알린 오류:", ", ".join(bits))
    return all(reached)


def check(dev, role):
    print(f"\n=== {dev} ({role}) ===")
    port, pk = scs.PortHandler(dev), scs.PacketHandler(0)
    if not port.openPort():
        report.append(f"{role}: {dev} 를 열 수 없음")
        return
    port.setBaudRate(1_000_000)
    found = {}
    for i in range(1, 11):
        for _ in range(3):
            model, c, _ = pk.ping(port, i)
            if c == scs.COMM_SUCCESS:
                found[i] = model
                break
    print("모터:", ", ".join(f"ID {i} (모델 {m})" for i, m in found.items()) or "없음")
    missing = [i for i in range(1, 7) if i not in found]
    if missing:
        print(f"  ! 대답이 없는 모터: {missing}  (전원 어댑터, 모터 사이 케이블을 확인하세요)")
    volts, temps = [], []
    for i in found:
        v, c1, _ = pk.read1ByteTxRx(port, i, VOLTAGE)
        t, c2, _ = pk.read1ByteTxRx(port, i, TEMPERATURE)
        if c1 == scs.COMM_SUCCESS: volts.append(v / 10)
        if c2 == scs.COMM_SUCCESS: temps.append(t)
    if volts:
        print(f"전압: {min(volts):.1f} ~ {max(volts):.1f} V" + ("   ! 낮음: 전원 어댑터가 연결됐나요?" if min(volts) < 4.5 else ""))
    if temps:
        print(f"온도: {min(temps)} ~ {max(temps)} °C" + ("   ! 뜨거움: 잠시 쉬게 하세요" if max(temps) > 60 else ""))

    reader = scs.GroupSyncRead(port, pk, PRESENT, 2)
    for i in range(1, 7):
        reader.addParam(i)
    ok, t0 = 0, time.perf_counter()
    for _ in range(100):
        if reader.txRxPacket() == scs.COMM_SUCCESS and all(reader.isAvailable(i, PRESENT, 2) for i in range(1, 7)):
            ok += 1
    hz = 100 / (time.perf_counter() - t0)
    print(f"동시 읽기: 100번 중 {ok}번 성공, 초당 {hz:.0f}번" + ("   ! 실패가 많음: USB 케이블과 포트를 바꿔 보세요" if ok < 90 else ""))

    def pose():
        if reader.txRxPacket() == scs.COMM_SUCCESS and all(reader.isAvailable(i, PRESENT, 2) for i in range(1, 7)):
            return [to_deg(signed(reader.getData(i, PRESENT, 2))) for i in range(1, 7)]
        return None
    # settings that let a motor answer but not move (a tool such as LeRobot may have changed them)
    moves = None
    if found:
        odd = []
        for i in sorted(found):
            mode, c1, e1 = pk.read1ByteTxRx(port, i, MODE)
            tl, c2, e2 = pk.read2ByteTxRx(port, i, TORQUE_LIMIT)
            mx, c3, _ = pk.read2ByteTxRx(port, i, MAX_TORQUE)
            err = (e1 or 0) | (e2 or 0)
            why = []
            if c1 == scs.COMM_SUCCESS and mode != 0: why.append(f"동작 모드 {mode} (위치 모드 0이 아님)")
            if c2 == scs.COMM_SUCCESS and tl < 50: why.append(f"토크 제한 {tl} (거의 0)")
            if c3 == scs.COMM_SUCCESS and mx < 50: why.append(f"최대 토크 {mx} (거의 0)")
            why += [txt for bit, txt in ERRORS.items() if err & bit]
            if why:
                odd.append(f"ID {i}: " + ", ".join(why))
        print("모터 설정: 정상" if not odd else "모터 설정:")
        for line in odd:
            print("  !", line)
        if odd:
            report.append(f"{role} 설정 이상: " + " / ".join(odd))
        dump(port, pk, sorted(found))
        if role == "팔로워" and 1 in found:
            print("움직임 시험: 어깨 회전(모터 1)을 10°씩 양쪽으로 돌렸다 돌아옵니다. 팔 주변을 비워 주세요...")
            one, both = nudge(port, pk, 1, sync=False), nudge(port, pk, 1, sync=True)
            moves = one and both
            if not one and not both:
                print("    → 모터에 힘은 들어가는데 자리를 못 옮겨요. 전원 어댑터 전압이 모터와 맞는지(7.4V 모터 = 5V,\n"
                      "      12V 모터 = 12V 어댑터), 위 레지스터 표의 '모드'가 0인지 확인하세요.")
            elif one != both:
                print("    → 한쪽 방식만 움직여요. 이 결과를 그대로 복사해 보내 주세요.")
    print("손으로 이 팔을 5초 동안 살짝 움직여 보세요 (어느 팔이 이 포트인지 확인)...")
    start, moved, t_end = pose(), [0.0] * 6, time.time() + 5
    while time.time() < t_end and start:
        p = pose()
        if p:
            moved = [max(m, abs(a - b)) for m, a, b in zip(moved, p, start)]
        time.sleep(0.05)
    big = [f"{JOINTS[k]} {moved[k]:.0f}°" for k in range(6) if moved[k] > 3]
    print("움직인 관절:", ", ".join(big) if big else "없음 (이 포트의 팔은 움직이지 않았어요)")
    report.append(f"{role} {dev}: 모터 {len(found)}/6, 전압 {min(volts, default=0):.1f}V, 읽기 {ok}/100 @{hz:.0f}Hz, 손 움직임 {'있음' if big else '없음'}"
                  + ("" if moves is None else f", 명령 움직임 {'정상' if moves else '안 됨'}"))
    port.closePort()


check(FOLLOWER, "팔로워")
if os.path.exists(LEADER):
    check(LEADER, "리더")
else:
    print(f"\n({LEADER} 없음: 리더 팔은 연결하지 않았어요)")

print("\n----- 진단 결과 (도움을 요청할 때 이 부분을 복사해 보내 주세요) -----")
for line in report:
    print(line)
print("WEBROBOT_REAL =", os.environ.get("WEBROBOT_REAL", "0"))
