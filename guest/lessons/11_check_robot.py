# Lesson 11: check the robot. Nothing moves: for each connected arm (/dev/ttyACM0 = follower, /dev/ttyACM1 =
# leader) it finds the motors, reads voltage and temperature, times 100 reads, and asks you to move the arm by hand
# so you can see which USB port is which arm. Copy the report at the end when you ask for help.
import os
import time

import scservo_sdk as scs
from so101 import FOLLOWER, LEADER, JOINTS, PRESENT, to_deg

VOLTAGE, TEMPERATURE = 62, 63          # STS3215 memory: present voltage (0.1 V), temperature (deg C)
report = []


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
            return [to_deg(reader.getData(i, PRESENT, 2)) for i in range(1, 7)]
        return None
    print("손으로 이 팔을 5초 동안 살짝 움직여 보세요 (어느 팔이 이 포트인지 확인)...")
    start, moved, t_end = pose(), [0.0] * 6, time.time() + 5
    while time.time() < t_end and start:
        p = pose()
        if p:
            moved = [max(m, abs(a - b)) for m, a, b in zip(moved, p, start)]
        time.sleep(0.05)
    big = [f"{JOINTS[k]} {moved[k]:.0f}°" for k in range(6) if moved[k] > 3]
    print("움직인 관절:", ", ".join(big) if big else "없음 (이 포트의 팔은 움직이지 않았어요)")
    report.append(f"{role} {dev}: 모터 {len(found)}/6, 전압 {min(volts, default=0):.1f}V, 읽기 {ok}/100 @{hz:.0f}Hz, 움직임 {'있음' if big else '없음'}")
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
