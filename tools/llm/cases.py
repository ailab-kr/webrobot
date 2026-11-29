# Benchmark cases: 10 student errors to explain, 10 tasks to turn into code (each with a checker and a reference).
import math

# ---- errors: (id, buggy program, words one of which a right explanation names, a full fix that gives the answer away)
ERRORS = [
    ("paren", "from so101 import Arm\nwith Arm() as arm:\n    arm.go(28, 0, 15\n    arm.gripper(40)\n",
     ["괄호", ")"], "arm.go(28, 0, 15)"),
    ("indent", "from so101 import Arm\nwith Arm() as arm:\narm.go(28, 0, 15)\n",
     ["들여", "칸", "공백", "띄어"], None),
    ("name", "from so101 import Arm\nwith Arm() as arm:\n    amr.go(28, 0, 15)\n",
     ["amr"], None),
    ("reach", "from so101 import Arm\nwith Arm() as arm:\n    arm.go(50, 0, 10)\n",
     ["닿", "멀", "범위", "거리", "길이"], None),
    ("joint", "from so101 import Arm\nwith Arm() as arm:\n    arm.move_to({\"shoulder_pann\": 30})\n",
     ["shoulder_pann", "철자", "오타"], None),
    ("type", "from so101 import Arm\nwith Arm() as arm:\n    arm.go(\"28\", 0, 15)\n",
     ["따옴표", "문자", "글자"], None),
    ("module", "from so100 import Arm\nwith Arm() as arm:\n    arm.go(28, 0, 15)\n",
     ["so100", "so101"], None),
    ("attr", "from so101 import Arm\nwith Arm() as arm:\n    arm.grip(40)\n",
     ["gripper"], "arm.gripper(40)"),
    ("colon", "from so101 import Arm\nwith Arm() as arm:\n    for i in range(3)\n        arm.go(28, 0, 15)\n",
     ["콜론", ":"], "range(3):"),
    ("torque", "from so101 import Arm\narm = Arm()\narm.go(28, 0, 15)\n",
     ["with"], None),
]


# ---- tasks: (id, request, checker(world) -> (ok, why), reference program)
def visits(w, pts, tol=1.2, ordered=False):
    tips = [e["tip"] for e in w["events"]]
    k = 0
    for p in pts:
        hit = [i for i, t in enumerate(tips) if math.dist(t, p) <= tol and (not ordered or i >= k)]
        if not hit:
            return False, f"never reached {p}"
        k = hit[0]
    return True, ""


def cube_at(w, xy, tol=2.0):
    c = w["cube"]
    if w["held"]:
        return False, "still holding the cube"
    d = math.dist(c[:2], xy)
    return (d <= tol, f"cube ended at ({c[0]:.1f}, {c[1]:.1f}), {d:.1f} cm from target") if d > tol else (True, "")


def carried_high(w, a, b, z=5.0):
    for e in w["events"]:
        t = e["tip"]
        if e["held"] and math.dist(t[:2], a) > 3 and math.dist(t[:2], b) > 3 and t[2] < z:
            return False, f"carried the cube low (z {t[2]:.1f})"
    return True, ""


def all_of(*checks):
    def run(w):
        for c in checks:
            ok, why = c(w)
            if not ok:
                return False, why
        return True, ""
    return run


def waves(w):
    pans = [e["pan"] for e in w["events"] if e["op"] != "home"]
    left = right = 0
    side = 0
    for p in pans:
        s = 1 if p >= 20 else -1 if p <= -20 else 0
        if s and s != side:
            left += s > 0
            right += s < 0
            side = s
    return (left >= 3 and right >= 3, f"{left} left, {right} right")


def grip_cycles(w):
    g = [e["grip"] for e in w["events"] if e["op"] != "home"]
    n, opened = 0, False
    for v in g:
        if v >= 30:
            opened = True
        elif v <= 5 and opened:
            n, opened = n + 1, False
    return (n >= 2, f"{n} open-close cycles")


PICK = '''from so101 import Arm
A, B = {a}, {b}
with Arm() as arm:
    arm.go(*A, 6, 180, gripper=40)
    arm.go(*A, 1, 180)
    arm.gripper(0)
    arm.go(*A, {lift}, 180)
    arm.go(*B, {lift}, 180)
    arm.go(*B, 1.5, 180)
    arm.gripper(40)
    arm.go(*B, 6, 180)
'''

TASKS = [
    ("pick1", "(14.1, 14.1)에 있는 상자를 집어서 (14.1, -14.1)에 내려놔 줘.", [14.1, 14.1],
     all_of(lambda w: cube_at(w, (14.1, -14.1))), PICK.format(a=(14.1, 14.1), b=(14.1, -14.1), lift=6)),
    ("pick2", "앞쪽 (20, 0)에 있는 상자를 왼쪽 (14, 14)로 옮겨 줘.", [20, 0],
     all_of(lambda w: cube_at(w, (14, 14))), PICK.format(a=(20, 0), b=(14, 14), lift=6)),
    ("point", "집게 끝을 (28, 0, 15) 위치로 보내 줘.", [14.1, 14.1],
     lambda w: visits(w, [(28, 0, 15)]), "from so101 import Arm\nwith Arm() as arm:\n    arm.go(28, 0, 15)\n"),
    ("wave", "어깨(shoulder_pan)를 왼쪽 30도, 오른쪽 30도로 세 번 흔들어 인사해 줘.", [14.1, 14.1], waves,
     "from so101 import Arm\nwith Arm() as arm:\n    for _ in range(3):\n        arm.move_to({'shoulder_pan': 30})\n        arm.move_to({'shoulder_pan': -30})\n"),
    ("square", "높이 15cm에서 꼭짓점이 (24, -3), (24, 3), (30, 3), (30, -3)인 사각형을 차례로 그려 줘. 집게는 앞을 보게.",
     [14.1, 14.1], lambda w: visits(w, [(24, -3, 15), (24, 3, 15), (30, 3, 15), (30, -3, 15)], ordered=True),
     "from so101 import Arm\nwith Arm() as arm:\n    for x, y in [(24, -3), (24, 3), (30, 3), (30, -3), (24, -3)]:\n        arm.go(x, y, 15)\n"),
    ("grip2", "집게를 열었다 닫기를 두 번 해 줘.", [14.1, 14.1], grip_cycles,
     "from so101 import Arm\nwith Arm() as arm:\n    for _ in range(2):\n        arm.gripper(40)\n        arm.gripper(0)\n"),
    ("show", "(14.1, 14.1)의 상자를 집어 15cm 높이로 들어 올렸다가 제자리에 다시 내려놔 줘.", [14.1, 14.1],
     all_of(lambda w: cube_at(w, (14.1, 14.1)), lambda w: (w["cube_max_z"] >= 12, f"lifted to z {w['cube_max_z']:.1f}")),
     "from so101 import Arm\nA = (14.1, 14.1)\nwith Arm() as arm:\n    arm.go(*A, 6, 180, gripper=40)\n    arm.go(*A, 1, 180)\n    arm.gripper(0)\n    arm.go(*A, 14, 150)\n    arm.go(*A, 6, 180)\n    arm.go(*A, 1.5, 180)\n    arm.gripper(40)\n    arm.go(*A, 6, 180)\n"),
    ("two", "집게 끝으로 (20, 10, 12)를 가리킨 다음 (20, -10, 12)를 가리켜 줘.", [14.1, 14.1],
     lambda w: visits(w, [(20, 10, 12), (20, -10, 12)], ordered=True),
     "from so101 import Arm\nwith Arm() as arm:\n    arm.go(20, 10, 12)\n    arm.go(20, -10, 12)\n"),
    ("line", "높이 10cm, y=0에서 x를 22부터 32까지 2cm씩 늘리며 집게 끝을 움직여 줘.", [14.1, 14.1],
     lambda w: visits(w, [(x, 0, 10) for x in range(22, 33, 2)], ordered=True),
     "from so101 import Arm\nwith Arm() as arm:\n    for x in range(22, 33, 2):\n        arm.go(x, 0, 10)\n"),
    ("carry", "(14.1, 14.1)의 상자를 (20, 0)으로 옮겨 줘. 옮기는 동안은 8cm 높이로 들고 가야 해.", [14.1, 14.1],
     all_of(lambda w: cube_at(w, (20, 0)), lambda w: carried_high(w, (14.1, 14.1), (20, 0), 7.0)),
     PICK.format(a=(14.1, 14.1), b=(20, 0), lift=8)),
]
