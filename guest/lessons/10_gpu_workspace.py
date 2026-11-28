# Lesson 10: the GPU. Where can the gripper tip reach? Try millions of joint poses, compute the tip of each with
# forward kinematics (lesson 5), and count the tips in 2 cm boxes ("voxels"). The same sum three ways:
#   1 plain Python, one pose at a time   2 numpy, a whole array at a time   3 the GPU, thousands of poses at once
# The GPU is this computer's graphics chip, through the browser's WebGPU: Linux in the tab sees it as Vulkan.
import base64
import math
import time

import numpy as np

import gpu
from so101 import H, L1, L2, L3, fk, view

# how far each joint turns (degrees) and how many steps of it we try
RANGES = {
    "shoulder_pan": (-110, 110, 96),
    "shoulder_lift": (-100, 100, 64),
    "elbow_flex": (-100, 90, 64),
    "wrist_flex": (-100, 100, 32),
}
VOX = 2.0                          # voxel edge, cm (try 1.0)
X0, Z0 = -38.0, -2.0               # the boxes cover x and y from -38 to 38 cm, z from -2 to 48 cm
NX, NZ = round(76 / VOX), round(50 / VOX)

steps = [np.linspace(a, b, n) for a, b, n in RANGES.values()]
N = math.prod(n for _, _, n in RANGES.values())


def say(text=""):
    print(text, flush=True)


def speed_bar(label, seconds, slowest):
    width = max(1, round(30 * math.log10(1 + 999 * seconds / slowest) / 3))
    say(f"   {label:12s} {'█' * width:30s} {seconds:10.3f} 초")


say(f"🔢 관절 4개의 조합: {' × '.join(str(n) for *_, n in RANGES.values())} = {N:,}개 자세")
say(f"   각 자세의 손끝 위치를 계산해 {VOX:g} cm 상자(복셀)에 셉니다. 책상 아래(z < 0)는 뺍니다.\n")

# ---- 1. plain Python: one pose at a time ----------------------------------------------------------------
say("① 순수 Python (for 문, 한 번에 자세 하나)")
SAMPLE = 20000
rng = np.random.default_rng(1)
poses = [{name: float(rng.uniform(a, b)) for name, (a, b, _) in RANGES.items()} for _ in range(SAMPLE)]
t0 = time.perf_counter()
for q in poses:
    fk(q)
py_s = (time.perf_counter() - t0) / SAMPLE * N
say(f"   {SAMPLE:,}개만 계산해 보고 전체 시간을 추정: 약 {py_s:,.0f}초 ({py_s / 60:.1f}분)\n")


# ---- 2. numpy: a whole array at a time --------------------------------------------------------------------
def grid_numpy():
    """The same count with numpy arrays: every pose, one pan angle (lift x elbow x wrist poses) per array."""
    pan, lift, elbow, wrist = steps
    d = np.radians
    t1 = np.broadcast_to(lift[:, None, None], (len(lift), len(elbow), len(wrist))).ravel().astype(np.float32)
    el = np.broadcast_to(elbow[None, :, None], (len(lift), len(elbow), len(wrist))).ravel().astype(np.float32)
    wr = np.broadcast_to(wrist[None, None, :], (len(lift), len(elbow), len(wrist))).ravel().astype(np.float32)
    count = np.zeros(NX * NX * NZ, np.int64)
    for p in pan.astype(np.float32):
        a1, a2 = d(t1), d(t1 + 90 + el)
        a3 = a2 + d(wr)
        r = L1 * np.sin(a1) + L2 * np.sin(a2) + L3 * np.sin(a3)
        z = H + L1 * np.cos(a1) + L2 * np.cos(a2) + L3 * np.cos(a3)
        x, y = r * np.cos(d(p)), r * np.sin(d(p))
        ix, iy, iz = (np.floor((v - o) / VOX).astype(np.int64) for v, o in ((x, X0), (y, X0), (z, Z0)))
        ok = (z >= 0) & (ix >= 0) & (ix < NX) & (iy >= 0) & (iy < NX) & (iz < NZ)
        count += np.bincount((iz[ok] * NX + iy[ok]) * NX + ix[ok], minlength=count.size)
    return count.reshape(NZ, NX, NX)


say("② numpy (배열 전체를 한 번에)")
t0 = time.perf_counter()
grid_np = grid_numpy()
np_s = time.perf_counter() - t0
say(f"   {np_s:.2f}초\n")

# ---- 3. the GPU: one small program (a shader) runs for every pose at once ---------------------------------
SHADER = """
#version 450
layout(local_size_x = 64) in;                                  // 64 poses per workgroup
layout(std430, binding = 0) buffer Grid { uint count[]; };     // the voxels: NZ x NX x NX counters
layout(push_constant) uniform P {
    float pan0, pan1; uint npan;   float lift0, lift1; uint nlift;
    float elb0, elb1; uint nelb;   float wr0, wr1; uint nwr;
    float H, L1, L2, L3, vox, x0, z0; uint nx, nz;
} p;

float at(float a, float b, uint n, uint k) { return a + (b - a) * float(k) / float(n - 1u); }   // like linspace

void main() {
    uint i = gl_GlobalInvocationID.y * gl_NumWorkGroups.x * 64u + gl_GlobalInvocationID.x;   // which pose
    if (i >= p.npan * p.nlift * p.nelb * p.nwr) return;
    float wr = at(p.wr0, p.wr1, p.nwr, i % p.nwr);         i /= p.nwr;
    float elb = at(p.elb0, p.elb1, p.nelb, i % p.nelb);    i /= p.nelb;
    float lift = at(p.lift0, p.lift1, p.nlift, i % p.nlift); i /= p.nlift;
    float pan = at(p.pan0, p.pan1, p.npan, i);

    // forward kinematics, as so101.fk() does it
    float t1 = radians(lift), t2 = radians(lift + 90.0 + elb), t3 = t2 + radians(wr);
    float r = p.L1 * sin(t1) + p.L2 * sin(t2) + p.L3 * sin(t3);
    float z = p.H + p.L1 * cos(t1) + p.L2 * cos(t2) + p.L3 * cos(t3);
    if (z < 0.0) return;                                   // under the table
    float x = r * cos(radians(pan)), y = r * sin(radians(pan));

    int ix = int(floor((x - p.x0) / p.vox)), iy = int(floor((y - p.x0) / p.vox)), iz = int(floor((z - p.z0) / p.vox));
    if (ix < 0 || iy < 0 || ix >= int(p.nx) || iy >= int(p.nx) || iz >= int(p.nz)) return;
    atomicAdd(count[(uint(iz) * p.nx + uint(iy)) * p.nx + uint(ix)], 1u);   // many poses can land in one box
}
"""

say("③ GPU (셰이더: 모든 자세를 동시에)")
name = gpu.device()
grid_gpu, gpu_s = None, None
if not name:
    say("   이 브라우저에는 WebGPU가 없어 GPU를 쓸 수 없습니다 (chrome://gpu 에서 WebGPU 확인).")
    say(f"   (이유: {gpu.why_not.splitlines()[0] if gpu.why_not else '알 수 없음'})")
else:
    say(f"   장치: {name}")
    t0 = time.perf_counter()
    gpu.compile_shader(SHADER)                     # GLSL -> SPIR-V, once (kept in ~/.cache/webrobot-gpu)
    say(f"   셰이더 컴파일 {time.perf_counter() - t0:.2f}초 (다음 실행부터는 저장된 것을 씁니다)")
    groups = (N + 63) // 64
    gx = min(groups, 4096)
    push = []
    for a, b, n in RANGES.values():
        push += [float(a), float(b), n]
    push += [H, L1, L2, L3, VOX, X0, Z0, NX, NZ]
    t0 = time.perf_counter()
    (grid_gpu,), gpu_ms = gpu.run(SHADER, groups=(gx, (groups + gx - 1) // gx), outputs=[((NZ, NX, NX), np.uint32)], push=push)
    gpu_s = time.perf_counter() - t0
    say(f"   {gpu_s:.2f}초 (그중 GPU 계산 {gpu_ms:.0f} ms, 나머지는 프로그램 시작과 결과 옮기기)")
    same = np.count_nonzero((grid_gpu > 0) == (grid_np > 0)) / grid_np.size
    say(f"   numpy 결과와 비교: 상자 {same * 100:.2f}% 일치 (경계에 걸친 자세는 소수점 차이로 옆 상자에 들어가기도 합니다)")
    say("GPU_OK" if same > 0.99 else "GPU_MISMATCH")
say()

# ---- the race ----------------------------------------------------------------------------------------------
say("🏁 같은 계산, 걸린 시간 (막대는 로그 눈금)")
speed_bar("순수 Python", py_s, py_s)
speed_bar("numpy", np_s, py_s)
if gpu_s:
    speed_bar("GPU", gpu_s, py_s)
    say(f"   GPU는 순수 Python보다 약 {py_s / gpu_s:,.0f}배, numpy보다 약 {np_s / gpu_s:,.1f}배 빠릅니다.")
say()

# ---- what we found -----------------------------------------------------------------------------------------
grid = grid_gpu if grid_gpu is not None else grid_np
filled = int(np.count_nonzero(grid))
say(f"📦 손끝이 닿는 상자 {filled:,}개 = 약 {filled * VOX ** 3 / 1000:.1f} 리터의 공간")
say("   옆에서 본 모습 (x: 앞뒤, z: 높이, 진할수록 많은 자세가 닿음)")
side = grid.sum(axis=1).astype(float)              # sum over y: the arm seen from its side
shades = " .:-=+*#%@"
top = np.log1p(side).max()
for iz in range(NZ - 1, -1, -1):
    row = "".join(shades[min(9, int(9 * math.log1p(c) / top + 0.999))] if c else " " for c in side[iz])
    say(f"   {Z0 + (iz + 0.5) * VOX:5.0f} │{row}│")
say("         └" + "─" * NX + "┘")
say(f"          {X0:<6.0f}{'x (cm)':^{NX - 12}}{-X0:>6.0f}")

# the 3D view: a cut-away model. All the boxes at once would hide each other (and the arm), so: cut off the half
# toward the viewer (y < 0), show the outer surface of the rest, and the cut face, coloured by how many poses reach
# each box
occ = grid > 0
inner = occ.copy()
for axis in range(3):
    for shift in (1, -1):
        inner &= np.roll(occ, shift, axis=axis)       # a box whose six neighbours are all filled is inside
show = occ & ~inner                                   # the surface
face = NX // 2 + 1                                    # the slice from y = 2 to 4 cm, just behind the arm
show[:, :face, :] = False
show[:, face, :] = occ[:, face, :]
iz, iy, ix = np.nonzero(show)
dens = np.log1p(grid[iz, iy, ix].astype(float))
level = np.round(255 * dens / dens.max()).astype(np.uint8)
packed = np.stack([ix, iy, iz, level], axis=1).astype(np.uint8)
view(f"cloud {VOX:g} {X0:g} {X0:g} {Z0:g} {base64.b64encode(packed.tobytes()).decode()}")
say("\n👀 왼쪽 3D 화면: 손끝이 닿는 공간을 반으로 자른 모형입니다. 겉면과 잘린 면이 보이고,")
say("   색은 그 상자에 닿는 자세의 수입니다 (노랑 = 많음, 파랑 = 겨우 닿음). 화면을 돌려 보세요.")
say("\n💡 도전: shoulder_pan은 팔을 빙글 돌리기만 합니다. 옆모습(r, z)을 한 번만 계산하고 돌리면")
say("   numpy도 수십 배 빨라집니다. 계산 방법(알고리즘)을 바꾸는 것도 하드웨어만큼 중요합니다.")
