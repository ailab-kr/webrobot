"""자율주행 자동차: a two-wheeled robot car with a front camera on an oval track with a yellow centre line.

Three ways to drive, the same steps a real self-driving stack grew through:
  1. 직접 운전      the arrow keys (the page sends them)
  2. 영상 처리      find the yellow line's pixels in the camera picture, steer toward their centre (a P controller)
  3. AI 따라 배우기  record (picture, steering) while someone drives, train a small neural network on it,
                    then let the network drive: behaviour cloning, the way early self-driving cars learned
"""
import math
import os
import tempfile

import numpy as np
import torch

from . import common as C

DT = 0.01
STRAIGHT, RADIUS, ROAD_W = 3.0, 1.2, 0.5
WHEEL_R, TRACK_W = 0.05, 0.22
CAM_RES = (96, 72)
MASK = (24, 10)                    # the network's input: the yellow mask of the road part of the picture, shrunk
ROAD_FROM = 0.3                    # the road starts below this fraction of the picture's height (above: sky, far grass)
LOOK = (0.3, 0.65)                 # the band the vision driver looks at: ahead of the car, not under it

URDF = f"""<?xml version="1.0"?>
<robot name="car">
  <link name="base"><inertial><mass value="1.5"/><inertia ixx="0.005" iyy="0.012" izz="0.015" ixy="0" ixz="0" iyz="0"/></inertial>
    <visual><geometry><box size="0.30 0.18 0.06"/></geometry></visual>
    <collision><geometry><box size="0.30 0.18 0.06"/></geometry></collision></link>
  {''.join(f'''
  <link name="wheel_{s}"><inertial><mass value="0.1"/><inertia ixx="0.0001" iyy="0.0001" izz="0.0001" ixy="0" ixz="0" iyz="0"/></inertial>
    <visual><origin rpy="1.5708 0 0"/><geometry><cylinder radius="{WHEEL_R}" length="0.03"/></geometry></visual>
    <collision><origin rpy="1.5708 0 0"/><geometry><cylinder radius="{WHEEL_R}" length="0.03"/></geometry></collision></link>
  <joint name="wheel_{s}" type="continuous"><parent link="base"/><child link="wheel_{s}"/>
    <origin xyz="-0.06 {y} -0.01"/><axis xyz="0 1 0"/></joint>''' for s, y in (("l", TRACK_W / 2), ("r", -TRACK_W / 2)))}
  <link name="swivel"><inertial><mass value="0.01"/><inertia ixx="1e-6" iyy="1e-6" izz="1e-6" ixy="0" ixz="0" iyz="0"/></inertial></link>
  <joint name="swivel" type="continuous"><parent link="base"/><child link="swivel"/><origin xyz="0.11 0 -0.03"/><axis xyz="0 0 1"/></joint>
  <link name="caster"><inertial><mass value="0.02"/><inertia ixx="1e-6" iyy="1e-6" izz="1e-6" ixy="0" ixz="0" iyz="0"/></inertial>
    <collision><geometry><sphere radius="0.02"/></geometry></collision></link>
  <joint name="caster" type="continuous"><parent link="swivel"/><child link="caster"/><origin xyz="-0.015 0 -0.0"/><axis xyz="0 1 0"/></joint>
</robot>
"""


def centre_line(n_arc=16):
    """Points around the oval's centre line (x along the straights), counter-clockwise from the bottom straight."""
    pts = []
    for side in (1, -1):
        x0 = side * STRAIGHT / 2
        pts.append((-x0, side * -RADIUS))
        pts.append((x0, side * -RADIUS))
        for k in range(1, n_arc):
            a = -math.pi / 2 + k * math.pi / n_arc
            pts.append((x0 + side * RADIUS * math.cos(a), side * RADIUS * math.sin(a)))
    return pts


def segments(pts):
    for a, b in zip(pts, pts[1:] + pts[:1]):
        mid = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
        yield mid, math.dist(a, b), math.atan2(b[1] - a[1], b[0] - a[0])


def off_centre(x, y):
    """Distance from the centre line (positive outside)."""
    if abs(x) <= STRAIGHT / 2:
        return abs(y) - RADIUS
    cx = math.copysign(STRAIGHT / 2, x)
    return math.hypot(x - cx, y) - RADIUS


def yaw_quat(yaw):
    return (math.cos(yaw / 2), 0.0, 0.0, math.sin(yaw / 2))


def yellow(rgb):
    r, g, b = (rgb[..., i].astype(np.int32) for i in range(3))
    return (r > 140) & (g > 120) & (b < 110) & (r - b > 60)


def trace_line(m, top, near=10):
    """Follow the yellow line up the picture from the bottom, row by row, keeping to pixels near the row below:
    other bits of yellow (the far side of the track) are ignored. Returns {row: x} up to row `top`."""
    out, x = {}, None
    for r in range(m.shape[0] - 1, top - 1, -1):
        cols = np.nonzero(m[r])[0]
        if x is not None:
            cols = cols[np.abs(cols - x) <= near]
        elif len(cols):
            cols = cols[np.abs(cols - cols[np.argmin(np.abs(cols - m.shape[1] / 2))]) <= near]   # start: nearest the middle
        if len(cols):
            x = float(cols.mean())
            out[r] = x
        elif x is not None and r < m.shape[0] * 0.8 and len(out) > 3:
            break                                     # the line ended (or turned out of view)
    return out


def mask_input(rgb):
    m = yellow(rgb)[int(rgb.shape[0] * ROAD_FROM):]
    h, w = m.shape
    m = m[: h // MASK[1] * MASK[1], : w // MASK[0] * MASK[0]]
    return m.reshape(MASK[1], h // MASK[1], MASK[0], w // MASK[0]).mean((1, 3)).astype(np.float32)


class Net(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.f = torch.nn.Sequential(torch.nn.Flatten(), torch.nn.Linear(MASK[0] * MASK[1], 64), torch.nn.ReLU(),
                                     torch.nn.Linear(64, 32), torch.nn.ReLU(), torch.nn.Linear(32, 1), torch.nn.Tanh())

    def forward(self, x):
        return self.f(x).squeeze(-1)


def main():
    gs, backend = C.init_genesis()
    sc = gs.Scene(show_viewer=False, sim_options=gs.options.SimOptions(dt=DT, substeps=2),
                  vis_options=gs.options.VisOptions(ambient_light=(0.5, 0.5, 0.5)))
    sc.add_entity(gs.morphs.Plane(), surface=gs.surfaces.Default(color=(0.35, 0.55, 0.35)))
    pts = centre_line()
    for (mx, my), length, yaw in segments(pts):
        q = yaw_quat(yaw)
        sc.add_entity(gs.morphs.Box(size=(length + 0.06, ROAD_W, 0.002), pos=(mx, my, 0.001), quat=q, fixed=True, collision=False),
                      surface=gs.surfaces.Default(color=(0.25, 0.25, 0.27)))
        sc.add_entity(gs.morphs.Box(size=(length + 0.01, 0.04, 0.002), pos=(mx, my, 0.0025), quat=q, fixed=True, collision=False),
                      surface=gs.surfaces.Default(color=(1.0, 0.85, 0.1)))
    urdf = os.path.join(tempfile.gettempdir(), "webrobot_car.urdf")
    with open(urdf, "w") as f:
        f.write(URDF)
    start = (0.0, -RADIUS, WHEEL_R + 0.012)
    car = sc.add_entity(gs.morphs.URDF(file=urdf, pos=start), surface=gs.surfaces.Default(color=(0.9, 0.2, 0.2)))
    cam = sc.add_camera(res=CAM_RES, pos=(0, 0, 1), lookat=(1, 0, 0), fov=80, GUI=False)
    sc.build()
    wheels = [car.get_joint("wheel_l").dofs_idx_local[0], car.get_joint("wheel_r").dofs_idx_local[0]]
    car.set_dofs_kv(np.array([2.0, 2.0]), wheels)
    car.set_dofs_force_range(np.array([-1.5, -1.5]), np.array([1.5, 1.5]), wheels)

    objects = [{"id": "car", "shape": "box", "size": [0.30, 0.18, 0.06], "color": "#e53935"},
               {"id": "camdot", "shape": "sphere", "size": 0.025, "color": "#212121"}]
    for i, ((mx, my), length, yaw) in enumerate(segments(pts)):
        objects.append({"id": f"r{i}", "shape": "box", "size": [length + 0.06, ROAD_W, 0.002], "color": "#424242", "static": [mx, my, 0.001, *yaw_quat(yaw)]})
        objects.append({"id": f"l{i}", "shape": "box", "size": [length + 0.01, 0.04, 0.003], "color": "#fdd835", "static": [mx, my, 0.003, *yaw_quat(yaw)]})
    C.send({"type": "scene", "title": "자율주행 자동차", "objects": objects, "keys": True,
            "camera": {"pos": [0, -5.5, 4.0], "lookat": [0, 0, 0]}, "follow": "car",
            "images": [{"id": "camera", "title": "자동차 카메라"}, {"id": "brain", "title": "인공지능이 보는 것 (노란 선, 파란 띠 = 앞을 보는 곳)"}],
            "charts": [{"id": "steer", "title": "핸들 (−1 오른쪽 … +1 왼쪽)", "series": ["핸들"], "x": "시간 (초)"},
                       {"id": "loss", "title": "AI 학습 오차 (🧠을 누르면 그려져요)", "series": ["오차"], "x": "학습 단계"}],
            "controls": [{"id": "mode", "kind": "select", "label": "누가 운전할까?", "value": "manual",
                          "options": [["manual", "① 내가 직접 (방향키)"], ["vision", "② 영상 처리 자율주행"], ["ai", "③ 따라 배운 AI"]]},
                         {"id": "speed", "kind": "slider", "label": "속도 (m/s)", "min": 0.1, "max": 1.2, "step": 0.05, "value": 0.5},
                         {"id": "gain", "kind": "slider", "label": "영상 처리: 핸들 민감도 (P)", "min": 0.2, "max": 5, "step": 0.1, "value": 2.5},
                         {"id": "record", "kind": "toggle", "label": "⏺ 운전 기록하기 (AI 교과서 만들기)", "value": False},
                         {"id": "train", "kind": "button", "label": "🧠 기록으로 AI 학습시키기"},
                         {"id": "reset", "kind": "button", "label": "↺ 출발점으로"}],
            "about": "① 방향키로 직접 몰아 보세요. ② 카메라 사진에서 노란 선을 찾아 그쪽으로 핸들을 꺾는 프로그램이 운전합니다. "
                     "③ ⏺을 켜고 몇 바퀴 운전한 뒤(①이나 ②로) 🧠을 누르면, AI가 '이런 사진일 땐 이렇게 꺾는다'를 배워 혼자 달립니다."})

    S = {"mode": "manual", "speed": 0.5, "gain": 2.5, "record": False}
    keys = {}
    data_x, data_y = [], []
    net, steer, go, last_mask, last_e = None, 0.0, 0.0, None, None
    pace, frame, shot, plot = C.Pacer(), C.Every(20), C.Every(12), C.Every(8)
    t, lap_t, was_left_half = 0.0, 0.0, False
    laps = []

    def reset():
        car.set_pos(np.array(start)); car.set_quat(np.array([1.0, 0, 0, 0])); car.zero_all_dofs_velocity()

    def train():
        nonlocal net
        if len(data_x) < 50:
            C.status(f"기록이 {len(data_x)}장뿐이에요. ⏺을 켜고 한 바퀴 이상 달려 주세요.")
            return
        X = torch.tensor(np.stack(data_x)); Y = torch.tensor(np.array(data_y, dtype=np.float32))
        m = Net(); opt = torch.optim.Adam(m.parameters(), lr=3e-3)
        C.send({"type": "clear_charts", "charts": ["loss"]})
        for ep in range(300):
            loss = (m(X) - Y).pow(2).mean()
            opt.zero_grad(); loss.backward(); opt.step()
            if ep % 10 == 0:
                C.point("loss", "오차", ep, float(loss))
        net = m.eval()
        C.status(f"사진 {len(X)}장으로 학습 끝 (오차 {float(loss):.3f}). '③ 따라 배운 AI'를 골라 보세요!")

    reset()
    C.status(f"{backend}에서 준비 완료. 방향키 ↑로 출발!")
    while True:
        for m in C.messages():
            if m["type"] == "quit":
                return
            if m["type"] == "keys":
                keys = m.get("keys", {})
            elif m["type"] == "control":
                k, v = m["id"], m["value"]
                if k in ("speed", "gain"):
                    S[k] = float(v)
                elif k == "mode":
                    S["mode"] = v
                    if v == "ai" and net is None:
                        C.status("아직 학습한 AI가 없어요. ⏺ 기록 → 🧠 학습을 먼저 해 주세요.")
                elif k == "record":
                    S["record"] = bool(v)
                    if v:
                        data_x.clear(); data_y.clear()
                elif k == "train":
                    train()
                elif k == "reset":
                    reset()

        pos, q = C.tensor(car.get_pos()), C.tensor(car.get_quat())
        yaw = math.atan2(2 * (q[0] * q[3] + q[1] * q[2]), 1 - 2 * (q[2] ** 2 + q[3] ** 2))
        fwd = np.array([math.cos(yaw), math.sin(yaw), 0])
        if shot():
            cam.set_pose(pos=pos + fwd * 0.12 + [0, 0, 0.14], lookat=pos + fwd * 0.7 + [0, 0, -0.05])
            rgb = np.asarray(cam.render(rgb=True)[0])
            last_mask = mask_input(rgb)
            H = rgb.shape[0]
            band = slice(int(H * LOOK[0]), int(H * LOOK[1]))
            path = trace_line(yellow(rgb), band.start)
            xs = np.array([x for r, x in path.items() if band.start <= r < band.stop])
            if len(xs) <= 3 and path:                 # the line leaves the picture before the band: use its far end
                far = min(path)
                xs = np.array([path[far]])
                if path[far] < 3 or path[far] > rgb.shape[1] - 4:              # out by a side: a sharp turn
                    xs = np.array([0.0 if path[far] < 3 else rgb.shape[1] - 1.0] * 4)
            vision = None
            if len(xs) >= 1:
                e = (xs.mean() / rgb.shape[1] - 0.5) * 2                 # where the line is: -1 left edge … +1 right edge
                de = 0.0 if last_e is None else (e - last_e) * 12        # how fast it moves (per second)
                last_e = e
                vision = float(np.clip(-(S["gain"] * e + 0.35 * de), -1, 1))
            brain = np.repeat(yellow(rgb)[..., None], 3, -1).astype(np.uint8) * 255
            brain[band, :, 2] = np.maximum(brain[band, :, 2], 70)        # the band it looks at, tinted blue
            for r, x in path.items():                                    # the traced line, in green
                brain[r, int(x)] = (60, 230, 90)
            if vision is not None:
                cx = int(xs.mean()); brain[band, max(0, cx - 1):cx + 1] = (255, 60, 60)
            C.image("camera", rgb); C.image("brain", brain)
            if os.environ.get("ARENA_SAVE"):                       # debugging: keep the pictures
                from PIL import Image
                n = len(os.listdir(os.environ["ARENA_SAVE"]))
                if n < 400:
                    Image.fromarray(np.concatenate([rgb, brain], 1)).save(
                        f"{os.environ['ARENA_SAVE']}/{n:03d}_t{t:05.1f}_x{pos[0]:+.1f}_y{pos[1]:+.1f}_s{steer:+.2f}.png")
            go = 0.0
            if S["mode"] == "manual":
                go = (1 if keys.get("up") else 0) - (1 if keys.get("down") else 0)
                steer = (1 if keys.get("left") else 0) - (1 if keys.get("right") else 0)
            elif S["mode"] == "vision":
                go, steer = 1, (vision if vision is not None else steer * 0.5)
            elif S["mode"] == "ai" and net is not None:
                with torch.no_grad():
                    go, steer = 1, float(net(torch.tensor(last_mask)[None])[0])
            if S["record"] and go > 0:
                data_x.append(last_mask); data_y.append(steer)
            v, w = go * S["speed"], steer * 2.5 * max(0.4, S["speed"])
            car.control_dofs_velocity(np.array([(v - w * TRACK_W / 2) / WHEEL_R, (v + w * TRACK_W / 2) / WHEEL_R]), wheels)
        sc.step()
        t += DT

        off = off_centre(pos[0], pos[1])
        left_half = pos[0] < 0
        if was_left_half and not left_half and pos[1] < 0:        # crossed the start line going round
            if t - lap_t > 3:
                laps.append(t - lap_t)
            lap_t = t
        was_left_half = left_half
        if frame():
            C.send({"type": "frame", "t": round(t, 2),
                    "poses": {"car": C.pose(pos + [0, 0, 0.02], q), "camdot": C.pose(pos + fwd * 0.12 + [0, 0, 0.06], (1, 0, 0, 0))},
                    "text": {"운전": {"manual": "사람", "vision": "영상 처리", "ai": "AI"}[S["mode"]],
                             "차선에서": f"{off * 100:+.0f} cm" + (" ⚠ 이탈!" if abs(off) > ROAD_W / 2 else ""),
                             "기록": f"{len(data_x)}장" + (" ⏺" if S["record"] else ""),
                             "랩 타임": f"{laps[-1]:.1f} 초" if laps else "-"}})
        if plot():
            C.point("steer", "핸들", t, steer)
        if abs(off) > 1.5:
            C.status("차가 길에서 너무 멀어졌어요. 출발점으로 돌아갑니다.")
            reset()
        pace.tick(DT)


if __name__ == "__main__":
    main()
