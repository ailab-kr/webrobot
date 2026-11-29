# Lesson 9: the robot show. Everything from lessons 3-7 in one performance, in five acts:
#   1 waking up (keyframes)  2 dance (motion from math)  3 drawing in the air (IK, a rainbow trail)
#   4 a trick with the cube (pick and place)  5 the finale
# Change the numbers, swap the acts, or write act 6 yourself.
import math
import time

from so101 import Arm, fk, ik, view

BPM = 120            # dance tempo
DANCE_BEATS = 16
CUBE, PLACE = (14.1, 14.1), (14.1, -14.1)


class ShowArm(Arm):
    """An Arm that also counts its moves and how far the gripper tip travelled."""
    writes, path_cm, _last = 0, 0.0, None

    def _write(self, pose):
        super()._write(pose)
        self.writes += 1
        tip = fk(pose)
        if self._last:
            self.path_cm += math.dist(tip, self._last)
        self._last = tip


def banner(title, sub=""):
    print()
    print("  " + "━" * 46)
    print(f"   {title}")
    if sub:
        print(f"   {sub}")
    print("  " + "━" * 46, flush=True)


def meter(label, value, total, width=28):
    filled = int(width * value / total)
    print(f"   {label:8s} ▕{'█' * filled}{'░' * (width - filled)}▏ {value * 100 // total:3d}%", flush=True)


def keyframes(arm, frames):
    for what, pose, seconds in frames:
        print(f"   ▸ {what}", flush=True)
        arm.move_to(pose, seconds)


def follow(arm, f, seconds, hz=25, meters=5, label=""):
    """Move along f(t) -> pose (what a dance or a drawing is). t is read from the clock, not counted in frames,
    so a slower computer sends fewer frames but keeps the tempo."""
    t0, shown = time.perf_counter(), 0
    while (t := time.perf_counter() - t0) < seconds:
        arm.move_to(f(t), seconds=1 / hz)
        if int(t / seconds * meters) > shown:
            shown += 1
            meter(label, shown, meters)
    arm.move_to(f(seconds), seconds=1 / hz)
    meter(label, meters, meters)


def box(*lines, width=46):
    print("   +" + "=" * width + "+")
    for line in lines:
        print(f"   |{line:^{width}}|")
    print("   +" + "=" * width + "+", flush=True)


print()
box("", "*  S O - 1 0 1    R O B O T   S H O W  *", "")
print("        ★  브라우저 안의 리눅스가 지휘하는 로봇 쇼  ★")

t_show = time.perf_counter()
view("trail off")                          # the 3D view keeps only the drawings of act 3
with ShowArm() as arm:

    banner("ACT 1 · 깨어나기", "키프레임: (자세, 시간)의 목록")
    keyframes(arm, [
        ("기지개 (천천히 몸을 편다)", {"shoulder_lift": -20, "elbow_flex": -95, "wrist_flex": -30}, 1.6),
        ("하품 (그리퍼를 크게)", {"gripper": 45, "wrist_flex": -45}, 0.7),
        ("입 다물기", {"gripper": 0, "wrist_flex": -20}, 0.4),
        ("왼쪽 두리번", {"shoulder_pan": 55, "wrist_flex": 10, "wrist_roll": 30}, 0.9),
        ("오른쪽 두리번", {"shoulder_pan": -55, "wrist_roll": -30}, 1.2),
        ("정면! 눈 깜빡", {"shoulder_pan": 0, "wrist_roll": 0, "gripper": 25}, 0.6),
        ("깜빡", {"gripper": 0}, 0.25),
        ("깜빡", {"gripper": 25}, 0.25),
        ("준비 완료", {"gripper": 0, "shoulder_lift": 0, "elbow_flex": -60, "wrist_flex": 0}, 0.8),
    ])

    banner(f"ACT 2 · 로봇 댄스 ({BPM} BPM, {DANCE_BEATS}박자)", "사인 함수 여섯 개가 겹쳐서 춤이 됩니다")
    beat = 60 / BPM
    w = 2 * math.pi / (2 * beat)          # one sway every two beats

    def dance(t):
        return {
            "shoulder_pan": 40 * math.sin(w * t),
            "shoulder_lift": -8 + 14 * math.sin(2 * w * t),
            "elbow_flex": -60 + 22 * math.sin(2 * w * t + math.pi / 2),
            "wrist_flex": 30 * math.sin(4 * w * t),
            "wrist_roll": 90 * math.sin(w * t + math.pi / 4),
            "gripper": 20 + 20 * math.sin(4 * w * t),
        }

    arm.move_to(dance(0), 0.8)
    follow(arm, dance, DANCE_BEATS * beat, meters=8, label="♪ 댄스")

    banner("ACT 3 · 공중 드로잉", "역기구학: 끝점 좌표만 정하면 관절 각도는 계산으로")

    def helix(t, T=6.0):                   # a rising spiral, three turns
        s = min(1.0, t / T)
        a = 3 * 2 * math.pi * s
        return ik(28 + 5 * math.cos(a), 5 * math.sin(a), 8 + 13 * s)

    def rose(t, T=7.0, petals=5):          # a rose curve on the wall in front: r = cos(5θ)
        a = math.pi * min(1.0, t / T)
        r = 6 * math.cos(petals * a)
        return ik(28, r * math.cos(a), 16 + r * math.sin(a))

    arm.move_to(helix(0), 1.2)
    view("clear")
    view("trail rainbow")                  # draw only while drawing
    follow(arm, helix, 6.0, label="🌀 나선")
    view("trail off")
    arm.move_to(rose(0), 1.2)
    view("trail rainbow")
    follow(arm, rose, 7.0, label="🌸 꽃")
    view("trail off")

    banner("ACT 4 · 상자 묘기", "작업 분해: 위로 → 내려가기 → 잡기 → 묘기 → 놓기")
    view("reset")                          # the cube back where it starts
    down = 180
    keyframes(arm, [
        ("상자 위로 날아가기", {**ik(*CUBE, 6, down), "gripper": 40, "wrist_roll": 0}, 1.6),
        ("살금살금 내려가기", ik(*CUBE, 1.0, down), 1.1),
        ("꽉 잡기", {"gripper": 0}, 0.6),
        ("번쩍 들어 올리기", ik(*CUBE, 14, 150), 1.0),        # high up the gripper tilts: pointing down, the wrist runs out of range (try 180)
        ("자랑하며 빙글", {"wrist_roll": 170}, 0.9),
        ("반대로 빙글", {"wrist_roll": -170}, 1.4),
        ("제자리", {"wrist_roll": 0}, 0.7),
        ("목표로 비행", ik(*PLACE, 12, 150), 1.8),
        ("사뿐히 내려놓기", ik(*PLACE, 1.5, down), 1.1),
        ("놓기", {"gripper": 40}, 0.5),
        ("빠져나오기", ik(*PLACE, 12, 150), 0.9),
    ])

    banner("ACT 5 · 피날레", "")
    keyframes(arm, [
        ("관객에게 손 흔들기", {"shoulder_pan": 0, "shoulder_lift": -15, "elbow_flex": -80, "wrist_flex": -10, "gripper": 35}, 1.2),
        ("흔들 →", {"wrist_flex": 30, "shoulder_pan": 15}, 0.3),
        ("흔들 ←", {"wrist_flex": -30, "shoulder_pan": -15}, 0.3),
        ("흔들 →", {"wrist_flex": 30, "shoulder_pan": 15}, 0.3),
        ("흔들 ←", {"wrist_flex": -30, "shoulder_pan": -15}, 0.3),
        ("정중하게 인사", {"shoulder_pan": 0, "shoulder_lift": 35, "elbow_flex": 10, "wrist_flex": 50, "gripper": 0}, 1.4),
        ("(잠시 멈춤)", {}, 0.8),
        ("고개 들기", {"shoulder_lift": 0, "elbow_flex": 0, "wrist_flex": 0}, 1.2),
    ])
    writes, path = arm.writes, arm.path_cm

seconds = time.perf_counter() - t_show
print()
box("T H E    E N D")
print(f"   공연 시간       {seconds:6.1f} 초")
print(f"   보낸 명령       {writes:6d} 번  (초당 {writes / seconds:.0f}번, 모두 /dev/ttyACM0 로)")
print(f"   끝점 이동 거리  {path / 100:6.2f} m")
print("\n   👏 앙코르? 숫자를 바꾸거나 ACT 6을 직접 만들어 다시 실행(F5)해 보세요!")
