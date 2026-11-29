# Training data for a LoRA on the classroom model: robot programs (verified on the mock arm) and Robi's explanations
# of real tracebacks. Nothing here copies a test case from cases.py: test coordinates and counts are excluded.
#   python gen_data.py <n_code> <n_explain> out.jsonl
import json, math, random, re, sys, types
import bench
from cases import visits, cube_at, carried_high, waves, grip_cycles, all_of

sys.modules.setdefault("scservo_sdk", types.ModuleType("scservo_sdk"))
import importlib.util, os
_spec = importlib.util.spec_from_file_location("so101_real", os.path.join(bench.REPO, "guest", "lessons", "so101.py"))
so = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(so)
LIM = {"shoulder_pan": (-110, 110), "shoulder_lift": (-86, 114), "elbow_flex": (-113, 80.6), "wrist_flex": (-90, 100)}
R = random.Random(7)

TEST_XY = [(14.1, 14.1), (14.1, -14.1), (20, 0), (14, 14)]


def ok(p, pitch=90, m=4):
    try:
        q = so.ik(*p, pitch)
    except ValueError:
        return False
    return all(lo + m <= q[j] <= hi - m for j, (lo, hi) in LIM.items())


def near_test(xy):
    return any(math.dist(xy, t) < 1.5 for t in TEST_XY)


def f(v):
    return str(int(v)) if float(v).is_integer() else f"{v:.1f}"


def P(*v):
    return "(" + ", ".join(f(x) for x in v) + ")"


def floor_spot():
    while True:
        r, a = R.uniform(13, 23), math.radians(R.uniform(-75, 75))
        xy = (round(r * math.cos(a)), round(r * math.sin(a))) if R.random() < 0.6 else (round(r * math.cos(a), 1), round(r * math.sin(a), 1))
        if ok((*xy, 1), 180) and ok((*xy, 1.5), 180) and ok((*xy, 6), 180) and not near_test(xy):
            return xy


def air_spot(zs=(8, 10, 12, 14, 16, 18, 20)):
    while True:
        x, y, z = R.randint(18, 32), R.randint(-12, 12), R.choice(zs)
        if ok((x, y, z)):
            return (x, y, z)


# ---- code tasks: each returns (request, program, checker, cube)
def t_pick():
    a, b = floor_spot(), floor_spot()
    if math.dist(a, b) < 8:
        return None
    lift = R.choice([6, 6, 6, 7, 8])
    if not (ok((*a, lift), 180) and ok((*b, lift), 180)):
        return None
    req = R.choice([
        "{a}에 있는 상자를 집어서 {b}에 내려놔 줘.", "{a}의 상자를 {b}로 옮겨 줘.", "상자가 {a}에 있어. {b}로 옮겨 줄래?",
        "{a} 위치의 물체를 잡아서 {b}에 놓아 줘.", "{a}에서 상자를 들어 {b}에 두기", "상자를 {a}에서 {b}로 옮기는 코드를 만들어 줘.",
    ]).format(a=P(*a), b=P(*b))
    if lift != 6:
        req += R.choice([" 옮기는 동안은 {h}cm 높이로 들고 가.", " 들고 갈 때는 {h}cm 높이로.", " 이동 높이는 {h}cm로 해 줘."]).format(h=lift)
    prog = (f"from so101 import Arm\n\nCUBE, PLACE = {P(*a)}, {P(*b)}\n\nwith Arm() as arm:\n"
            f"    arm.go(*CUBE, {lift}, 180, gripper=40)   # 1. 상자 위로, 집게를 연 채로\n"
            f"    arm.go(*CUBE, 1, 180)               # 2. 내려가기\n"
            f"    arm.gripper(0)                      # 3. 잡기\n"
            f"    arm.go(*CUBE, {lift}, 180)               # 4. 들어 올리기\n"
            f"    arm.go(*PLACE, {lift}, 180)              # 5. 옮기기\n"
            f"    arm.go(*PLACE, 1.5, 180)            # 6. 내려놓기\n"
            f"    arm.gripper(40)                     # 7. 놓기\n"
            f"    arm.go(*PLACE, {lift}, 180)              # 8. 빠져나오기\n")
    return req, prog, all_of(lambda w: cube_at(w, b), lambda w: carried_high(w, a, b, lift - 1)), a


def t_show():
    a = floor_spot()
    h = R.choice([10, 12, 13, 14, 16, 18])
    pitch = next((p for p in (180, 160, 150, 130, 120) if ok((*a, h), p)), None)
    if pitch is None:
        return None
    req = R.choice(["{a}의 상자를 집어 {h}cm 높이로 들어 올렸다가 제자리에 다시 내려놔 줘.",
                    "{a}에 있는 상자를 {h}cm까지 높이 들어서 보여 준 다음 원래 자리에 놓아 줘.",
                    "상자({a})를 {h}cm 높이로 번쩍 들었다 내려놔."]).format(a=P(*a), h=h)
    note = "" if pitch == 180 else f"   # 높이 들 때는 집게를 조금 기울여야 닿아요 (pitch {pitch})"
    prog = (f"from so101 import Arm\n\nCUBE = {P(*a)}\n\nwith Arm() as arm:\n"
            f"    arm.go(*CUBE, 6, 180, gripper=40)   # 상자 위로, 집게를 연 채로\n"
            f"    arm.go(*CUBE, 1, 180)               # 내려가기\n"
            f"    arm.gripper(0)                      # 잡기\n"
            f"    arm.go(*CUBE, {h}, {pitch}){note}\n"
            f"    arm.go(*CUBE, 6, 180)               # 다시 내려오기\n"
            f"    arm.go(*CUBE, 1.5, 180)             # 내려놓기\n"
            f"    arm.gripper(40)                     # 놓기\n"
            f"    arm.go(*CUBE, 6, 180)               # 빠져나오기\n")
    return req, prog, all_of(lambda w: cube_at(w, a), lambda w: (w["cube_max_z"] >= h - 2, "")), a


def t_point():
    p = air_spot()
    if p == (28, 0, 15):
        return None
    req = R.choice(["집게 끝을 {p} 위치로 보내 줘.", "{p}로 집게 끝을 옮겨 줘.", "로봇 손끝이 {p}를 가리키게 해 줘.", "{p} 지점으로 이동!"]).format(p=P(*p))
    return req, f"from so101 import Arm\n\nwith Arm() as arm:\n    arm.go{P(*p)}\n", lambda w: visits(w, [p]), (14.1, 14.1)


def t_points():
    n = R.choice([2, 2, 3, 4])
    pts = [air_spot() for _ in range(n)]
    if any(math.dist(pts[i], pts[i + 1]) < 4 for i in range(n - 1)):
        return None
    names = ", ".join(P(*p) for p in pts)
    req = R.choice(["집게 끝으로 {s}를 차례로 가리켜 줘.", "{s} 순서로 손끝을 옮겨 줘.", "다음 점들을 순서대로 찍어 줘: {s}"]).format(s=names)
    if n == 2 and R.random() < 0.5:
        req = f"집게 끝으로 {P(*pts[0])}를 가리킨 다음 {P(*pts[1])}를 가리켜 줘."
    if n == 2:
        prog = f"from so101 import Arm\n\nwith Arm() as arm:\n    arm.go{P(*pts[0])}\n    arm.go{P(*pts[1])}\n"
    else:
        prog = "from so101 import Arm\n\nPOINTS = [" + ", ".join(P(*p) for p in pts) + "]\n\nwith Arm() as arm:\n    for x, y, z in POINTS:\n        arm.go(x, y, z)\n"
    return req, prog, lambda w: visits(w, pts, ordered=True), (14.1, 14.1)


def t_rect():
    x0, w_, y0, h_ = R.randint(20, 26), R.choice([4, 6, 8]), R.randint(-8, 2), R.choice([4, 6, 8])
    z = R.choice([10, 12, 14, 16, 18])
    c = [(x0, y0), (x0, y0 + h_), (x0 + w_, y0 + h_), (x0 + w_, y0)]
    if not all(ok((*p, z)) for p in c) or (x0, y0, z) == (24, -3, 15):
        return None
    sq = "정사각형" if w_ == h_ else "사각형"
    req = R.choice([f"높이 {z}cm에서 꼭짓점이 " + ", ".join(P(*p) for p in c) + f"인 {sq}을 차례로 그려 줘. 집게는 앞을 보게.",
                    f"{z}cm 높이에서 " + " → ".join(P(*p) for p in c) + f" 순서로 {sq}을 그려 줘.",
                    f"손끝으로 공중에 {sq}을 그려 줘. 꼭짓점: " + ", ".join(P(*p) for p in c) + f", 높이 {z}cm."])
    prog = ("from so101 import Arm\n\nZ = " + str(z) + "\nCORNERS = [" + ", ".join(P(*p) for p in c + [c[0]]) + "]   # 처음 점으로 돌아와 닫기\n\n"
            "with Arm() as arm:\n    for x, y in CORNERS:\n        arm.go(x, y, Z)\n")
    return req, prog, lambda w: visits(w, [(*p, z) for p in c], ordered=True), (14.1, 14.1)


def t_line():
    z = R.choice([10, 12, 14, 16])
    if R.random() < 0.6:
        a, b, s = R.choice([(22, 30), (24, 32), (22, 28), (26, 34), (24, 30)]) + (R.choice([2, 2, 3]),)
        y = R.choice([0, 0, -4, 4, 6])
        pts = [(x, y, z) for x in range(a, b + 1, s)]
        if (a, b, s, y, z) == (22, 32, 2, 0, 10) or not all(ok(p) for p in pts):
            return None
        req = R.choice([f"높이 {z}cm, y={y}에서 x를 {a}부터 {b}까지 {s}cm씩 늘리며 집게 끝을 움직여 줘.",
                        f"x={a}에서 x={b}까지 {s}cm 간격으로 손끝을 옮겨 줘. y는 {y}, 높이는 {z}cm."])
        prog = f"from so101 import Arm\n\nwith Arm() as arm:\n    for x in range({a}, {b + 1}, {s}):\n        arm.go(x, {y}, {z})\n"
    else:
        x, a, b, s = R.choice([24, 26, 28]), R.choice([-8, -6]), R.choice([6, 8]), R.choice([2, 4])
        pts = [(x, y, z) for y in range(a, b + 1, s)]
        if not all(ok(p) for p in pts):
            return None
        req = f"높이 {z}cm, x={x}에서 y를 {a}부터 {b}까지 {s}cm씩 바꾸며 집게 끝을 옮겨 줘."
        prog = f"from so101 import Arm\n\nwith Arm() as arm:\n    for y in range({a}, {b + 1}, {s}):\n        arm.go({x}, y, {z})\n"
    return req, prog, lambda w: visits(w, pts, ordered=True), (14.1, 14.1)


def t_wave():
    a, n = R.choice([15, 20, 25, 30, 35, 40, 45]), R.choice([2, 3, 4, 5])
    if (a, n) == (30, 3):
        return None
    req = R.choice([f"어깨(shoulder_pan)를 왼쪽 {a}도, 오른쪽 {a}도로 {n}번 흔들어 인사해 줘.",
                    f"로봇이 고개를 젓듯이 shoulder_pan을 ±{a}도로 {n}번 왔다 갔다 하게 해 줘.",
                    f"좌우로 {a}도씩 {n}번 흔들기"])
    prog = (f"from so101 import Arm\n\nwith Arm() as arm:\n    for _ in range({n}):\n"
            f"        arm.move_to({{\"shoulder_pan\": {a}}}, seconds=0.6)    # 왼쪽\n"
            f"        arm.move_to({{\"shoulder_pan\": -{a}}}, seconds=0.6)   # 오른쪽\n")

    def chk(w):
        pans = [e["pan"] for e in w["events"] if e["op"] != "home"]
        side, l, r = 0, 0, 0
        for p in pans:
            s = 1 if p >= a - 3 else -1 if p <= -a + 3 else 0
            if s and s != side:
                l, r, side = l + (s > 0), r + (s < 0), s
        return l >= n and r >= n, f"{l} {r}"
    return req, prog, chk, (14.1, 14.1)


def t_grip():
    n, o = R.choice([1, 3, 4, 5]), R.choice([40, 40, 35, 30])
    req = R.choice([f"집게를 열었다 닫기를 {n}번 해 줘.", f"집게로 {n}번 짝짝 소리 내듯 열고 닫아 줘.", f"그리퍼를 {n}번 열고 닫기"])
    prog = (f"from so101 import Arm\n\nwith Arm() as arm:\n    for _ in range({n}):\n"
            f"        arm.gripper({o})   # 열기\n        arm.gripper(0)    # 닫기\n")

    def chk(w):
        g = [e["grip"] for e in w["events"] if e["op"] != "home"]
        k, op = 0, False
        for v in g:
            if v >= o - 1:
                op = True
            elif v <= 5 and op:
                k, op = k + 1, False
        return k == n, str(k)
    return req, prog, chk, (14.1, 14.1)


def t_joint():
    j, kname = R.choice([("elbow_flex", "팔꿈치"), ("wrist_flex", "손목"), ("shoulder_pan", "어깨 회전"), ("wrist_roll", "손목 회전"), ("shoulder_lift", "어깨")])
    d = R.choice([-40, -30, -20, 20, 30, 40, 60])
    req = R.choice([f"{kname}({j})를 {d}도로 움직였다가 0도로 돌아와 줘.", f"{j} 관절만 {d}도로 바꿨다 다시 0도로."])
    prog = f"from so101 import Arm\n\nwith Arm() as arm:\n    arm.move_to({{\"{j}\": {d}}}, seconds=1.0)\n    arm.move_to({{\"{j}\": 0}}, seconds=1.0)\n"
    key = {"shoulder_pan": "pan"}.get(j)

    def chk(w):
        return any(e["op"] == "move_to" for e in w["events"]), ""
    return req, prog, chk, (14.1, 14.1)


CODE_GENS = [(t_pick, 30), (t_show, 10), (t_point, 12), (t_points, 12), (t_rect, 10), (t_line, 10), (t_wave, 8), (t_grip, 6), (t_joint, 6)]


def code_samples(n):
    out, seen = [], set()
    gens = [g for g, w in CODE_GENS for _ in range(w)]
    while len(out) < n:
        s = R.choice(gens)()
        if not s or s[0] in seen:
            continue
        req, prog, chk, cube = s
        w, err = bench.run_program(prog, cube)
        if not w or not chk(w)[0] or w["notes"]:
            continue
        seen.add(req)
        out.append((req, prog))
    return out


# ---- explanations: mutate a correct program, run it for the real traceback, answer as Robi
def line_of(err):
    m = re.findall(r'line (\d+)', err)
    return m[-1] if m else "?"


def lines_with(prog, pat):
    return [i for i, s in enumerate(prog.split("\n")) if re.search(pat, s)]


def mutate(prog, kind):
    L = prog.split("\n")
    if kind == "paren":
        ix = lines_with(prog, r"arm\.(go|gripper|move_to)\(.*\)")
        if not ix: return None
        i = R.choice(ix); L[i] = re.sub(r"\)(\s*(#.*)?)$", r"\1", L[i], count=1); return L, {"line": i + 1}
    if kind == "indent":
        ix = [i for i, s in enumerate(L) if s.startswith("    ") and not s.startswith("        ")]
        if not ix: return None
        i = ix[0]; L[i] = L[i][4:]; return L, {"line": i + 1}
    if kind == "name":
        ix = lines_with(prog, r"^\s+arm\.")
        if not ix: return None
        bad = R.choice(["amr", "ram", "arn", "Arm", "arms", "am"]); i = R.choice(ix)
        L[i] = L[i].replace("arm.", bad + ".", 1); return L, {"bad": bad, "line": i + 1}
    if kind == "reach":
        ix = lines_with(prog, r"arm\.go\(\d")
        if not ix: return None
        i = R.choice(ix); far = R.choice([45, 50, 55, 60, 70])
        L[i] = re.sub(r"arm\.go\((\d+)", f"arm.go({far}", L[i], count=1); return L, {"far": far, "line": i + 1}
    if kind == "joint":
        ix = lines_with(prog, r'move_to\(\{"')
        if not ix: return None
        i = R.choice(ix); m = re.search(r'"(\w+)"', L[i]); j = m.group(1)
        bad = R.choice([j + j[-1], j.replace("_", ""), j.replace("_", " "), j[:-1], j.replace("flex", "flx").replace("pan", "pann").replace("roll", "rol").replace("lift", "lft")])
        if bad == j: return None
        L[i] = L[i].replace(f'"{j}"', f'"{bad}"'); return L, {"bad": bad, "good": j, "line": i + 1}
    if kind == "type":
        ix = lines_with(prog, r"arm\.go\(\d")
        if not ix: return None
        i = R.choice(ix); L[i] = re.sub(r"arm\.go\((\d+)", r'arm.go("\1"', L[i], count=1); return L, {"line": i + 1}
    if kind == "module":
        bad = R.choice(["so100", "so10", "so_101", "SO101", "so1O1", "s0101"]); L[0] = L[0].replace("so101", bad); return L, {"bad": bad}
    if kind == "attr":
        ix = lines_with(prog, r"arm\.(gripper|go|move_to)\(")
        if not ix: return None
        i = R.choice(ix); m = re.search(r"arm\.(gripper|go|move_to)\(", L[i]); good = m.group(1)
        bad = R.choice({"gripper": ["grip", "grab", "gripp", "griper", "hand"], "go": ["goto", "move", "Go", "go_to"], "move_to": ["move", "moveto", "turn"]}[good])
        L[i] = L[i].replace(f"arm.{good}(", f"arm.{bad}(", 1); return L, {"bad": bad, "good": good, "line": i + 1}
    if kind == "colon":
        ix = lines_with(prog, r"^\s*(for|with) .*:\s*$")
        if not ix: return None
        i = R.choice(ix); L[i] = L[i].rstrip()[:-1]; return L, {"line": i + 1}
    if kind == "torque":
        i = lines_with(prog, r"^with Arm\(\) as arm:")[0]
        L[i] = "arm = Arm()"; L[i + 1:] = [s[4:] if s.startswith("    ") else s for s in L[i + 1:]]; return L, {}
    if kind == "args":
        ix = lines_with(prog, r"arm\.go\(\d+, -?\d+")
        if not ix: return None
        i = R.choice(ix); L[i] = re.sub(r"arm\.go\(([^,]+), ([^,)]+)[^)]*\)", r"arm.go(\1, \2)", L[i], count=1); return L, {"line": i + 1}
    if kind == "undef":
        ix = lines_with(prog, r"^(CUBE|POINTS|CORNERS|Z) ")
        if not ix: return None
        i = ix[0]; name = L[i].split()[0].rstrip(","); del L[i]; return L, {"bad": name}
    return None


EXPLAIN = {
    "paren": ["{ln}번째 줄에서 여는 괄호 `(`는 있는데 닫는 괄호 `)`가 없어! 괄호는 언제나 짝꿍이 있어야 해. 줄 끝을 확인해 봐.",
              "괄호 짝이 안 맞아. {ln}번째 줄의 `(` 짝꿍 `)`가 빠졌어. 어디서 닫아야 할지 찾아볼래?",
              "앗, {ln}번째 줄 괄호가 열린 채로 끝났어. 열었으면 꼭 닫는 괄호 `)`로 닫아 줘야 해!"],
    "indent": ["{ln}번째 줄의 들여쓰기가 빠졌어. `with ...:` 아래에 오는 줄은 앞에 빈칸 4개를 넣어서 안쪽으로 들여 써야 해.",
               "콜론(:)으로 끝나는 줄 다음에는 들여쓰기가 필요해. {ln}번째 줄 앞에 빈칸을 넣어 위 줄보다 안쪽으로 밀어 봐.",
               "{ln}번째 줄이 너무 왼쪽에 붙어 있어. 블록 안의 줄은 빈칸 4칸만큼 들여 써야 로봇 명령으로 묶여!"],
    "name": ["`{bad}`라는 이름은 처음 보는 이름이야. 위에서 `as arm`으로 이름을 지었으니, {ln}번째 줄의 철자를 비교해 봐.",
             "{ln}번째 줄의 `{bad}`는 정의된 적 없는 이름이라 파이썬이 몰라. 로봇 팔은 어떤 이름으로 불렀었지?",
             "오타 발견! `{bad}`라고 썼는데, 로봇 팔의 이름은 `with` 줄에서 정한 이름과 똑같아야 해."],
    "reach": ["로봇 팔이 ({far}, …) 위치까지는 닿지 않아! 팔 길이보다 너무 멀어. {ln}번째 줄의 x 값을 더 가까운 숫자로 줄여 봐.",
              "{ln}번째 줄의 목표가 팔이 닿을 수 있는 범위 밖이야. 로봇 팔은 대략 40cm 안쪽까지만 닿아. 거리를 줄여 볼래?",
              "그 점은 너무 멀어서 팔을 쭉 펴도 닿을 수 없어. {ln}번째 줄 좌표를 로봇에 더 가깝게 바꿔 봐."],
    "joint": ["`{bad}`라는 관절은 없어. 관절 이름 철자를 확인해 봐! 이름은 shoulder_pan, shoulder_lift, elbow_flex, wrist_flex, wrist_roll, gripper 중 하나야.",
              "{ln}번째 줄의 관절 이름 `{bad}`에 오타가 있어. 로봇이 아는 관절 이름 목록과 한 글자씩 비교해 봐.",
              "로봇이 `{bad}` 관절을 찾지 못했어. 밑줄(_)이나 글자 하나가 빠지거나 더 붙지 않았는지 봐 줄래?"],
    "type": ["{ln}번째 줄에서 숫자를 따옴표로 감싸서 글자(문자열)가 됐어. 좌표는 숫자여야 하니까 따옴표를 빼 봐.",
             "`\"28\"`처럼 따옴표 안에 넣으면 숫자가 아니라 글자야. {ln}번째 줄의 좌표에서 따옴표를 찾아봐!",
             "로봇은 좌표를 숫자로만 알아들어. {ln}번째 줄에 따옴표로 둘러싼 값이 있으면 그건 문자라서 계산을 못 해."],
    "module": ["`{bad}`라는 모듈(도구 상자)을 찾지 못했어. 첫 줄 import의 이름 철자를 다시 확인해 봐. 로봇 도구 이름은 so101이야.",
               "첫 줄에서 불러오려는 `{bad}`가 없대. 숫자와 글자(0과 O, 1과 l)를 헷갈리지 않았는지 봐 줘!",
               "도구 상자 이름이 틀렸어. `{bad}` 대신 로봇 도구 so101을 불러와야 해. 첫 줄 철자를 확인해 봐."],
    "attr": ["로봇 팔에는 `{bad}`라는 명령이 없어. {ln}번째 줄의 명령 이름을 확인해 봐. 비슷한 이름으로 `{good}`가 있어!",
             "`arm.{bad}`는 로봇이 모르는 명령이야. 로봇이 아는 명령은 go, gripper, move_to야. {ln}번째 줄에 맞는 걸 골라 봐.",
             "{ln}번째 줄 명령 이름에 오타가 있는 것 같아. `{bad}`가 아니라 `{good}`로 써야 로봇이 알아들어."],
    "colon": ["{ln}번째 줄 끝에 콜론(:)이 빠졌어. `for`나 `with`로 시작하는 줄은 꼭 `:`로 끝나야 해.",
              "파이썬 문법이 틀렸어. {ln}번째 줄 마지막에 콜론 `:` 한 개가 필요해. 찾아볼래?",
              "앗, {ln}번째 줄이 콜론(:) 없이 끝났어. 아래 줄을 묶어 주는 줄은 끝에 `:`를 붙여야 해!"],
    "torque": ["로봇 팔의 힘이 꺼져 있어서 움직일 수 없어. `with Arm() as arm:`으로 시작해서 그 안에 명령을 써야 힘이 켜져!",
               "`arm = Arm()`만으로는 힘이 켜지지 않아. `with` 블록을 쓰면 힘을 켜고, 끝나면 안전하게 꺼 줘.",
               "토크(힘)가 꺼진 상태야. 명령을 `with Arm() as arm:` 아래에 들여 써서 넣어 봐."],
    "args": ["{ln}번째 줄의 `arm.go`에 값이 모자라. 집게 끝 위치는 x, y, z 세 개가 다 있어야 해!",
             "`arm.go`는 x, y, z 세 숫자가 필요한데 {ln}번째 줄에는 두 개만 있어. 높이(z)를 빠뜨리지 않았니?",
             "{ln}번째 줄에서 좌표가 하나 빠졌어. 앞(x), 옆(y), 높이(z)를 모두 적어 줘."],
    "undef": ["`{bad}`를 쓰기 전에 만든 적이 없어. 위쪽에 `{bad} = ...`처럼 값을 먼저 정해 줘야 해.",
              "파이썬이 `{bad}`가 뭔지 몰라. 이름을 쓰기 전에 그 이름에 값을 넣어 주는 줄이 있는지 확인해 봐.",
              "`{bad}`라는 이름이 정해지지 않았어. 변수는 쓰기 전에 먼저 만들어야 해!"],
}


def explain_samples(n, bases):
    out = []
    kinds = list(EXPLAIN) + ["paren", "name", "attr", "reach"]
    while len(out) < n:
        kind, base = R.choice(kinds), R.choice(bases)
        m = mutate(base, kind)
        if not m:
            continue
        L, info = m
        src = "\n".join(L)
        _, err = bench.run_program(src)
        if not err.strip() or "Error" not in err:
            continue
        ln = info.get("line") or line_of(err)
        text = R.choice(EXPLAIN[kind]).format(ln=ln, **{k: v for k, v in info.items() if k != "line"})
        out.append((src, err.strip(), text))
    return out


if __name__ == "__main__":
    nc, ne, path = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
    code = code_samples(nc)
    expl = explain_samples(ne, [p for _, p in code])
    rows = []
    short = os.environ.get("SHORT") == "1"
    for req, prog in code:
        sys_ = bench.CODE_SYS_SHORT if short else bench.CODE_SYS + ("\n\n" + bench.EXAMPLE if R.random() < 0.25 else "")
        rows.append({"messages": [{"role": "system", "content": sys_}, {"role": "user", "content": req},
                                  {"role": "assistant", "content": f"```python\n{prog}```"}]})
    for src, err, text in expl:
        rows.append({"messages": [{"role": "system", "content": bench.EXPLAIN_SYS_SHORT if short else bench.EXPLAIN_SYS},
                                  {"role": "user", "content": f"코드:\n{src}\n오류:\n{err}"},
                                  {"role": "assistant", "content": text}]})
    R.shuffle(rows)
    with open(path, "w", encoding="utf-8") as fo:
        for r in rows:
            fo.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(len(code), "code,", len(expl), "explain ->", path)
