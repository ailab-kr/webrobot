"""드론 조종사 되기: a Crazyflie (cf2x) held in the air by a PID controller whose gains the students set.

The controller is the classic cascade: position error -> wanted acceleration -> wanted tilt -> propeller speeds.
Students tune the outer loops (height, sideways); the inner attitude loop is fixed so the drone stays flyable.
"""
import math

import numpy as np

from . import common as C

DT = 0.01
HOVER = 14468.4                    # rpm: the cf2x hovers here (measured: 0.5 s at this speed keeps z within 2 mm)
RPM_PER_ACC = 738.0                # rpm per m/s^2 of vertical acceleration: m / (8 KF hover) for this drone
# how each propeller's speed turns the drone (measured in Genesis): roll (x), pitch (y), yaw (z)
MIX = np.array([[-1, -1, -1], [-1, 1, 1], [1, 1, -1], [1, -1, 1]], dtype=float)
ATT_P, ATT_D, YAW_P, YAW_D = 3000.0, 290.0, 1000.0, 100.0
MAX_TILT = 0.35                    # rad

PRESETS = {
    "good": {"z_p": 9, "z_d": 4.2, "z_i": 1.0, "xy_p": 4, "xy_d": 3},
    "p_only": {"z_p": 9, "z_d": 0, "z_i": 0, "xy_p": 4, "xy_d": 0},
    "slow": {"z_p": 1.5, "z_d": 6, "z_i": 0, "xy_p": 0.8, "xy_d": 3},
    "wild": {"z_p": 20, "z_d": 1, "z_i": 0, "xy_p": 10, "xy_d": 1},
}
ROUTE = [(0, 0, 1.0), (1, 0, 1.2), (1, 1, 0.8), (-1, 1, 1.4), (-1, -1, 1.0), (0, 0, 1.0)]


def euler(q):
    w, x, y, z = q
    roll = math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y))
    pitch = math.asin(max(-1, min(1, 2 * (w * y - z * x))))
    yaw = math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z))
    return np.array([roll, pitch, yaw])


def main():
    gs, backend = C.init_genesis()
    sc = gs.Scene(show_viewer=False, sim_options=gs.options.SimOptions(dt=DT))
    sc.add_entity(gs.morphs.Plane())
    drone = sc.add_entity(gs.morphs.Drone(file="urdf/drones/cf2x.urdf", pos=(0, 0, 0.05)))
    sc.build()

    g = dict(PRESETS["good"])
    controls = [
        {"id": "preset", "kind": "select", "label": "미리 정한 값", "value": "good",
         "options": [["good", "추천값 (안정)"], ["p_only", "P만 (흔들흔들)"], ["slow", "P 작고 D 큼 (굼뜸)"], ["wild", "P 너무 큼 (불안)"]]},
        {"id": "z_p", "kind": "slider", "label": "높이 P (얼마나 세게 되돌아갈까)", "min": 0, "max": 25, "step": 0.5, "value": g["z_p"]},
        {"id": "z_d", "kind": "slider", "label": "높이 D (속도에 브레이크)", "min": 0, "max": 10, "step": 0.2, "value": g["z_d"]},
        {"id": "z_i", "kind": "slider", "label": "높이 I (남은 오차 모으기)", "min": 0, "max": 4, "step": 0.1, "value": g["z_i"]},
        {"id": "xy_p", "kind": "slider", "label": "옆으로 P", "min": 0, "max": 12, "step": 0.2, "value": g["xy_p"]},
        {"id": "xy_d", "kind": "slider", "label": "옆으로 D", "min": 0, "max": 8, "step": 0.2, "value": g["xy_d"]},
        {"id": "tx", "kind": "slider", "label": "목표 x (m)", "min": -1.5, "max": 1.5, "step": 0.1, "value": 0},
        {"id": "ty", "kind": "slider", "label": "목표 y (m)", "min": -1.5, "max": 1.5, "step": 0.1, "value": 0},
        {"id": "tz", "kind": "slider", "label": "목표 높이 (m)", "min": 0.2, "max": 2.0, "step": 0.1, "value": 1.0},
        {"id": "route", "kind": "toggle", "label": "경로 비행 (점 6개 차례로)", "value": False},
        {"id": "gust", "kind": "button", "label": "💨 돌풍"},
        {"id": "reset", "kind": "button", "label": "↺ 바닥에서 다시"},
    ]
    objects = [{"id": "drone", "shape": "drone", "size": 0.12, "color": "#3d5afe"},
               {"id": "target", "shape": "sphere", "size": 0.04, "color": "#ff5252", "opacity": 0.8}]
    objects += [{"id": f"wp{i}", "shape": "sphere", "size": 0.025, "color": "#ffb300", "opacity": 0.5, "static": [*p, 1, 0, 0, 0]}
                for i, p in enumerate(ROUTE[:-1])]
    C.send({"type": "scene", "title": "드론 조종사 되기", "objects": objects, "controls": controls,
            "camera": {"pos": [2.6, -2.6, 2.0], "lookat": [0, 0, 0.8]}, "follow": "drone",
            "charts": [{"id": "height", "title": "높이 (m)", "series": ["목표", "드론"], "x": "시간 (초)"},
                       {"id": "err", "title": "목표까지 거리 (m)", "series": ["거리"], "x": "시간 (초)"}],
            "about": "P는 목표에서 멀수록 세게 당기는 힘, D는 빠르게 움직일 때 거는 브레이크, I는 오래 남은 오차를 조금씩 메우는 힘이에요. "
                     "'P만'을 골라 흔들림을 보고, D를 올려 흔들림이 멎는지 확인해 보세요."})

    target = np.array([0, 0, 1.0])
    integ, route_on, route_i, gust = 0.0, False, 0, 0
    pace, frame, plot, t = C.Pacer(), C.Every(30), C.Every(10), 0.0

    def reset():
        drone.set_pos(np.array([0, 0, 0.05])); drone.set_quat(np.array([1.0, 0, 0, 0])); drone.zero_all_dofs_velocity()

    reset()
    C.status(f"{backend}에서 비행 준비 완료")
    while True:
        for m in C.messages():
            if m["type"] == "quit":
                return
            if m["type"] != "control":
                continue
            k, v = m["id"], m["value"]
            if k == "preset" and v in PRESETS:
                g.update(PRESETS[v])
                C.send({"type": "controls", "values": PRESETS[v]})
            elif k in g:
                g[k] = float(v)
            elif k in ("tx", "ty", "tz"):
                target["xyz".index(k[1])] = float(v)
            elif k == "route":
                route_on, route_i = bool(v), 0
            elif k == "gust":
                gust = 30
            elif k == "reset":
                reset(); integ = 0.0

        pos, vel = C.tensor(drone.get_pos()), C.tensor(drone.get_vel())
        q, ang = C.tensor(drone.get_quat()), C.tensor(drone.get_ang())
        if route_on:
            target = np.array(ROUTE[route_i], dtype=float)
            if np.linalg.norm(target - pos) < 0.12 and route_i < len(ROUTE) - 1:
                route_i += 1
        e = target - pos
        integ = float(np.clip(integ + e[2] * DT, -0.5, 0.5))
        az = g["z_p"] * e[2] - g["z_d"] * vel[2] + g["z_i"] * integ
        ax = g["xy_p"] * e[0] - g["xy_d"] * vel[0]
        ay = g["xy_p"] * e[1] - g["xy_d"] * vel[1]
        want = np.array([np.clip(-ay / 9.81, -MAX_TILT, MAX_TILT), np.clip(ax / 9.81, -MAX_TILT, MAX_TILT), 0.0])
        att = euler(q)
        torque = np.array([ATT_P * (want[0] - att[0]) - ATT_D * ang[0],
                           ATT_P * (want[1] - att[1]) - ATT_D * ang[1],
                           YAW_P * (want[2] - att[2]) - YAW_D * ang[2]])
        thrust = HOVER + RPM_PER_ACC * az / max(0.5, math.cos(att[0]) * math.cos(att[1]))
        rpm = thrust + MIX @ torque
        if gust:
            rpm += np.array([2500, -2500, -2500, 2500]) * (1 if gust > 20 else -0.3)
            gust -= 1
        drone.set_propellers_rpm(np.clip(rpm, 0, 25000))
        sc.step()
        t += DT

        if frame():
            C.send({"type": "frame", "t": round(t, 2), "poses": {"drone": C.pose(pos, q), "target": C.pose(target, (1, 0, 0, 0))},
                    "text": {"높이": f"{pos[2]:.2f} m", "목표까지": f"{np.linalg.norm(e):.2f} m",
                             "기울기": f"{math.degrees(att[0]):+.0f}° / {math.degrees(att[1]):+.0f}°"}})
        if plot():
            C.point("height", "목표", t, target[2]); C.point("height", "드론", t, pos[2])
            C.point("err", "거리", t, np.linalg.norm(e))
        if pos[2] < -0.5 or np.linalg.norm(pos) > 20:
            C.status("드론이 날아가 버렸어요! 값을 바꾸고 ↺를 눌러 보세요.")
            reset(); integ = 0.0
        pace.tick(DT)


if __name__ == "__main__":
    main()
