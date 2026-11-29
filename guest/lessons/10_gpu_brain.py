# Lesson 10: a fast brain. Balls light up one after another, and the robot must touch each one with its gripper tip.
# It has no formula (no inverse kinematics): for every ball it tries all 12.6 million joint poses, computes where the
# tip of each one would be (forward kinematics, lesson 5), and moves to the closest. "Try everything" works for any
# robot and any rule, but it is a lot of arithmetic, so how fast the brain is decides how many balls it touches.
#   round 1: the numpy brain (the CPU)      round 2: the GPU brain (this computer's graphics chip, through WebGPU)
import math
import time

import numpy as np

import gpu
from so101 import H, S, L1, L2, L3, Arm, fk, view

ROUND = 15.0                        # seconds per round
MOVE = 0.6                          # seconds for one move to a ball
TOUCH = 1.5                         # cm: closer than this is a touch
# the poses tried: how far each joint turns (degrees) and how many steps of it
RANGES = {
    "shoulder_pan": (-110, 110, 96),
    "shoulder_lift": (-100, 100, 64),
    "elbow_flex": (-100, 90, 64),
    "wrist_flex": (-100, 100, 32),
}
N = math.prod(n for *_, n in RANGES.values())
steps = [np.linspace(a, b, n, dtype=np.float32) for a, b, n in RANGES.values()]


def say(text=""):
    print(text, flush=True)


def banner(title="", big="", small=""):
    view(f"banner {title}|{big}|{small}")


def pose_of(i):
    """Pose number i (0 .. N-1) -> joint angles: the same numbering as the shader below."""
    q = {}
    for name, (a, b, n) in reversed(RANGES.items()):
        q[name] = float(a + (b - a) * (i % n) / (n - 1))
        i //= n
    return q


def make_balls(count, seed=7):
    """Random places the arm can reach, in front of it and above the table, not too close to each other."""
    rng, balls = np.random.default_rng(seed), []
    while len(balls) < count:
        q = {name: rng.uniform(a, b) for name, (a, b, _) in RANGES.items()}
        x, y, z = fk(q)
        if 3 < z < 22 and 14 < math.hypot(x, y) < 30 and x > 0 and all(math.dist((x, y, z), p) > 8 for p in balls[-2:]):
            balls.append((x, y, z))
    return balls


# ---- brain 1: numpy, the whole array of poses at a time, one pan angle (lift x elbow x wrist poses) per array ---
pan, lift, elbow, wrist = steps
T1 = np.broadcast_to(lift[:, None, None], (len(lift), len(elbow), len(wrist))).ravel()
EL = np.broadcast_to(elbow[None, :, None], (len(lift), len(elbow), len(wrist))).ravel()
WR = np.broadcast_to(wrist[None, None, :], (len(lift), len(elbow), len(wrist))).ravel()


def think_numpy(ball):
    bx, by, bz = ball
    best_d, best_i = np.inf, -1
    for k, p in enumerate(pan):
        d = np.radians
        a1, a2 = d(T1), d(T1 + 90 + EL)
        a3 = a2 + d(WR)
        r = S + L1 * np.sin(a1) + L2 * np.sin(a2) + L3 * np.sin(a3)
        z = H + L1 * np.cos(a1) + L2 * np.cos(a2) + L3 * np.cos(a3)
        x, y = r * np.cos(d(p)), r * np.sin(d(p))
        dist = (x - bx) ** 2 + (y - by) ** 2 + (z - bz) ** 2
        dist[z < 0] = np.inf                                   # under the table
        j = int(np.argmin(dist))
        if dist[j] < best_d:
            best_d, best_i = float(dist[j]), k * T1.size + j
    return best_i, math.sqrt(best_d)


# ---- brain 2: the GPU, one small program (a shader) runs for every pose at once ------------------------------------
# Each GPU thread takes one (pan, lift) pair and tries all its elbow x wrist poses, keeping its closest one; numpy then
# picks the best of those 6,144 answers.
SHADER = """
#version 450
layout(local_size_x = 64) in;
layout(std430, binding = 0) buffer Out { uint out_[]; };        // per thread: distance (float bits), pose number
layout(push_constant) uniform P {
    float pan0, pan1; uint npan;   float lift0, lift1; uint nlift;
    float elb0, elb1; uint nelb;   float wr0, wr1; uint nwr;
    float H, S, L1, L2, L3, bx, by, bz;
} p;

float at(float a, float b, uint n, uint k) { return a + (b - a) * float(k) / float(n - 1u); }   // like linspace

void main() {
    uint t = gl_GlobalInvocationID.x;                          // which (pan, lift) pair
    if (t >= p.npan * p.nlift) return;
    float pan = at(p.pan0, p.pan1, p.npan, t / p.nlift);
    float lift = at(p.lift0, p.lift1, p.nlift, t % p.nlift);
    float bestD = 1e30;
    uint bestI = 0u;
    for (uint e = 0u; e < p.nelb; e++) {
        for (uint w = 0u; w < p.nwr; w++) {
            float elb = at(p.elb0, p.elb1, p.nelb, e), wr = at(p.wr0, p.wr1, p.nwr, w);
            // forward kinematics, as so101.fk() does it
            float t1 = radians(lift), t2 = radians(lift + 90.0 + elb), t3 = t2 + radians(wr);
            float r = p.S + p.L1 * sin(t1) + p.L2 * sin(t2) + p.L3 * sin(t3);
            float z = p.H + p.L1 * cos(t1) + p.L2 * cos(t2) + p.L3 * cos(t3);
            vec3 tip = vec3(r * cos(radians(pan)), r * sin(radians(pan)), z);
            vec3 d = tip - vec3(p.bx, p.by, p.bz);
            if (z >= 0.0 && dot(d, d) < bestD) { bestD = dot(d, d); bestI = (t * p.nelb + e) * p.nwr + w; }
        }
    }
    out_[t * 2u] = floatBitsToUint(bestD);
    out_[t * 2u + 1u] = bestI;
}
"""
PAIRS = len(pan) * len(lift)
gpu_ms_total = 0.0


def think_gpu(ball):
    global gpu_ms_total
    push = []
    for a, b, n in RANGES.values():
        push += [float(a), float(b), n]
    push += [H, S, L1, L2, L3, *map(float, ball)]
    (out,), ms = gpu.run(SHADER, groups=(PAIRS + 63) // 64, outputs=[(PAIRS * 2, np.uint32)], push=push)
    gpu_ms_total += ms
    d, idx = out[0::2].view(np.float32), out[1::2]
    j = int(np.argmin(d))
    return int(idx[j]), math.sqrt(float(d[j]))


# ---- a round: touch as many balls as you can in ROUND seconds ------------------------------------------------------
def play(arm, name, think, balls):
    view("targets " + ";".join(f"{x:.1f},{y:.1f},{z:.1f}" for x, y, z in balls))
    view("clear")
    banner(name, "준비…", f"{ROUND:.0f}초 동안 공을 몇 개나 터치할까요?")
    arm.move_to({"shoulder_pan": 0, "shoulder_lift": -20, "elbow_flex": 20, "wrist_flex": 60}, seconds=1.0)
    time.sleep(0.6)
    say(f"\n▶ {name}: {ROUND:.0f}초 시작!")
    t0, touched, found, k = time.perf_counter(), 0, [], 0
    while time.perf_counter() - t0 < ROUND and k < len(balls):
        left = ROUND - (time.perf_counter() - t0)
        view(f"target {k} next")
        banner(name, "🤔 생각 중…", f"공 {k + 1} · 자세 {N / 10000:,.0f}만 개 계산 · 남은 시간 {left:.0f}초")
        s = time.perf_counter()
        i, dist = think(balls[k])
        think_s = time.perf_counter() - s
        found.append((i, dist, think_s))
        q = pose_of(i)
        banner(name, f"찾았다! {think_s:.2f}초", f"가장 가까운 자세: {dist:.1f} cm 차이 → 이동")
        arm.move_to(q, seconds=MOVE)
        hit = dist < TOUCH
        touched += hit
        view(f"target {k} {'hit' if hit else 'miss'}")
        say(f"   공 {k + 1}: 생각 {think_s:6.2f}초 → {'터치 ✓' if hit else f'{dist:.1f} cm 모자람'}")
        k += 1
    banner(name, f"{touched}개 터치", f"{ROUND:.0f}초 동안 · 공 하나 생각하는 데 평균 {sum(f[2] for f in found) / max(1, k):.2f}초")
    say(f"   ⏱ {name}: {ROUND:.0f}초 동안 {touched}개 터치")
    time.sleep(1.5)
    return touched, found


# ---- the lesson -----------------------------------------------------------------------------------------------
say("🎯 공이 차례로 노랗게 빛나면 로봇이 손끝으로 터치합니다.")
say(f"   로봇은 공식(역기구학) 없이, 공마다 관절 4개의 모든 조합 {N:,}개를 다 계산해서")
say("   손끝이 공에 가장 가까운 자세를 고릅니다. 뇌가 빠를수록 많이 터치합니다.\n")

# how long would plain Python (one pose at a time, a for loop) take for one ball?
SAMPLE = 20000
qs = [pose_of(i * 613) for i in range(SAMPLE)]
t0 = time.perf_counter()
for q in qs:
    fk(q)
py_s = (time.perf_counter() - t0) / SAMPLE * N
say(f"🐢 순수 Python 뇌(for 문)라면 공 하나에 약 {py_s:,.0f}초({py_s / 60:.0f}분): {ROUND:.0f}초 동안 0개입니다. 생략!")

gpu_name = gpu.device()
if gpu_name:
    say(f"⚡ GPU: {gpu_name}")
    gpu.compile_shader(SHADER)                # GLSL -> SPIR-V once, before the clock starts
else:
    say("⚡ 이 브라우저에는 WebGPU가 없어 GPU 뇌는 쉽니다 (chrome://gpu 에서 WebGPU 확인).")
    say(f"   (이유: {gpu.why_not.splitlines()[0] if gpu.why_not else '알 수 없음'})")

balls = make_balls(40)
with Arm() as arm:
    view("trail fade")
    np_touched, np_found = play(arm, "① numpy 뇌 (CPU)", think_numpy, balls)
    if gpu_name:
        gpu_touched, gpu_found = play(arm, "② GPU 뇌", think_gpu, balls)

say("\n🏁 결과")
say(f"   🐢 순수 Python  0개   (공 하나에 약 {py_s / 60:.0f}분)")
say(f"   🧠 numpy       {np_touched:2d}개   {'█' * np_touched}")
if gpu_name:
    say(f"   ⚡ GPU         {gpu_touched:2d}개   {'█' * gpu_touched}")
    per_np = sum(f[2] for f in np_found) / len(np_found)
    per_gpu = sum(f[2] for f in gpu_found) / len(gpu_found)
    say(f"   공 하나 생각하는 시간: numpy {per_np:.2f}초, GPU {per_gpu:.2f}초 → GPU가 약 {per_np / per_gpu:.0f}배 빠름.")
    say(f"   (그중 GPU가 실제로 계산한 시간은 {gpu_ms_total / len(gpu_found):.0f} ms, 나머지는 프로그램 시작과 결과 옮기기.)")
    say(f"   공 사이에는 팔이 움직이는 {MOVE}초가 있어서, 터치한 개수 차이는 생각 시간 차이보다 작습니다.")
    same = sum(abs(a[1] - b[1]) < 0.05 for a, b in zip(np_found, gpu_found))
    say(f"   같은 공에 대한 답 비교: {same}/{min(len(np_found), len(gpu_found))}개 같은 거리")
    say("GPU_OK" if same == min(len(np_found), len(gpu_found)) else "GPU_MISMATCH")
    banner(f"결과: {ROUND:.0f}초 동안 터치한 공", f"🧠 {np_touched}개  vs  ⚡ {gpu_touched}개", "numpy 뇌 vs GPU 뇌 · 순수 Python 뇌는 0개")
else:
    banner(f"결과: {ROUND:.0f}초 동안 터치한 공", f"🧠 {np_touched}개", "numpy 뇌 · WebGPU가 있는 크롬에서 GPU 뇌와 겨뤄 보세요")

say("\n💡 도전")
say("   1. RANGES의 단계 수를 절반으로 줄여 보세요. numpy 뇌가 빨라지지만 터치가 빗나가기 시작합니다 (정확도와 속도).")
say("   2. 손끝 공식(r, z)은 shoulder_pan과 상관이 없습니다. think_numpy에서 r, z를 한 번만 계산하게 바꾸면")
say("      numpy도 훨씬 빨라집니다. 계산 방법(알고리즘)을 바꾸는 것도 하드웨어만큼 중요합니다.")
