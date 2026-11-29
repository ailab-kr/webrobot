"""스스로 나는 법을 배우는 드론: thousands of Crazyflies learn, by reinforcement learning (PPO), to fly to a target.

Nobody writes a controller here. Each drone gets the target's direction, its own tilt and speed, and outputs four
propeller speeds; it scores points for getting closer and loses them for crashing. The page shows a few of the
drones while all of them learn, and a chart of the score.
"""
import math
import os
import time

import numpy as np
import torch

from . import common as C
from .drone_pid import HOVER
from .ppo import PPO

DT = 0.01
EPISODE = 1000                       # steps: 10 s
SHOW = 9                             # drones drawn on the page (a 3x3 grid of separate worlds)
SPACING = 3.0


ACT = 0.3                            # an action of +-1 is +-30 % of the hover speed: random tries do not crash at once


class DroneEnv:
    obs_dim, act_dim, episode = 17, 4, EPISODE

    def __init__(self, gs, n):
        self.gs, self.num_envs = gs, n
        self.scene = gs.Scene(show_viewer=False, sim_options=gs.options.SimOptions(dt=DT),
                              rigid_options=gs.options.RigidOptions(enable_collision=True))
        self.scene.add_entity(gs.morphs.Plane())
        self.drone = self.scene.add_entity(gs.morphs.Drone(file="urdf/drones/cf2x.urdf", pos=(0, 0, 1.0)))
        self.scene.build(n_envs=n)
        self.device = gs.device
        z = lambda *s: torch.zeros(*s, device=self.device)
        self.target, self.last_a, self.prev_d = z(n, 3), z(n, 4), z(n)
        self.t = torch.zeros(n, dtype=torch.long, device=self.device)
        self.reached = 0
        self.on_step = None

    def new_target(self, idx):
        k = len(idx)
        self.target[idx] = torch.stack([torch.rand(k, device=self.device) * 2 - 1, torch.rand(k, device=self.device) * 2 - 1,
                                        torch.rand(k, device=self.device) + 0.5], -1)

    def reset_idx(self, idx):
        if len(idx) == 0:
            return
        start = torch.zeros(len(idx), 3, device=self.device)
        start[:, 2] = 1.0
        self.drone.set_pos(start, envs_idx=idx, zero_velocity=True)
        self.drone.set_quat(torch.tensor([[1.0, 0, 0, 0]], device=self.device).repeat(len(idx), 1), envs_idx=idx, zero_velocity=True)
        self.drone.zero_all_dofs_velocity(idx)
        self.new_target(idx)
        self.last_a[idx] = 0
        self.t[idx] = 0
        self.prev_d[idx] = (self.target[idx] - start).norm(dim=-1)

    def obs(self):
        pos, q = self.drone.get_pos(), self.drone.get_quat()
        rel = self.target - pos
        return torch.cat([rel.clamp(-1, 1), q, self.drone.get_vel() * 0.5, self.drone.get_ang() * 0.25, self.last_a], -1), rel

    def reset(self):
        self.reset_idx(torch.arange(self.num_envs, device=self.device))
        return self.obs()[0]

    def step(self, a):
        self.drone.set_propellers_rpm((1 + ACT * a) * HOVER)
        self.scene.step()
        self.t += 1
        obs, rel = self.obs()
        d = rel.norm(dim=-1)
        q = self.drone.get_quat()
        up = 1 - 2 * (q[:, 1] ** 2 + q[:, 2] ** 2)               # the body z axis' vertical part
        pos = self.drone.get_pos()
        crash = (pos[:, 2] < 0.1) | (d > 3) | (up < 0.3)
        r = 10 * (self.prev_d - d) - 0.002 * (a - self.last_a).pow(2).sum(-1) - 0.0005 * self.drone.get_ang().pow(2).sum(-1)
        hit = d < 0.1
        r = r + hit.float() * 1.0 - crash.float() * 10.0
        self.prev_d = d
        self.last_a = a.clone()
        if hit.any():                                            # a new target for drones that reached theirs
            idx = hit.nonzero().squeeze(-1)
            self.reached += len(idx)
            self.new_target(idx)
            self.prev_d[idx] = (self.target[idx] - pos[idx]).norm(dim=-1)
        done = crash | (self.t >= EPISODE)
        if done.any():
            self.reset_idx(done.nonzero().squeeze(-1))
            obs = self.obs()[0]
        if self.on_step:
            self.on_step(crash)
        return obs, r, done, {}


def main():
    gs, backend = C.init_genesis()
    n = int(os.environ.get("ARENA_ENVS", 4096 if backend != "cpu" else 64))
    t0 = time.time()
    env = DroneEnv(gs, n)
    offsets = np.array([[(i % 3 - 1) * SPACING, (i // 3 - 1) * SPACING, 0] for i in range(SHOW)])
    objects = []
    for i in range(SHOW):
        objects += [{"id": f"d{i}", "shape": "drone", "size": 0.25, "color": "#3d5afe"},
                    {"id": f"t{i}", "shape": "sphere", "size": 0.06, "color": "#ff5252", "opacity": 0.8},
                    {"id": f"pad{i}", "shape": "box", "size": [2.2, 2.2, 0.004], "color": "#2b3442", "static": [*offsets[i], 1, 0, 0, 0]}]
    C.send({"type": "scene", "title": "스스로 나는 법을 배우는 드론", "objects": objects,
            "camera": {"pos": [7, -9, 7], "lookat": [0, 0, 0.8]},
            "controls": [{"id": "train", "kind": "toggle", "label": "학습하기 (끄면 일시정지)", "value": True},
                         {"id": "watch", "kind": "button", "label": "▶ 지금 실력 보기 (실제 속도)"},
                         {"id": "restart", "kind": "button", "label": "↺ 처음부터 다시 배우기"}],
            "charts": [{"id": "score", "title": "평균 점수 (한 판)", "series": ["점수"], "x": "학습 반복"},
                       {"id": "reach", "title": "반복마다 목표에 닿은 횟수", "series": ["도달"], "x": "학습 반복"}],
            "about": f"드론 {n:,}대가 동시에 연습합니다. 처음엔 프로펠러를 아무렇게나 돌려 떨어지지만, 목표에 가까워지면 점수를 받고 "
                     "떨어지면 점수를 잃으면서 점점 잘 날게 돼요. 화면에는 그중 9대만 보여요. 아무도 비행 규칙을 알려 주지 않았어요!"})

    state = {"crashes": 0}
    frame = C.Every(15)

    def show(crash=None):
        if crash is not None:
            state["crashes"] += int(crash[:SHOW].sum())
        if not frame():
            return
        pos, q, tg = C.tensor(env.drone.get_pos()[:SHOW]), C.tensor(env.drone.get_quat()[:SHOW]), C.tensor(env.target[:SHOW])
        poses = {}
        for i in range(SHOW):
            poses[f"d{i}"] = C.pose(pos[i] + offsets[i], q[i])
            poses[f"t{i}"] = C.pose(tg[i] + offsets[i], (1, 0, 0, 0))
        C.send({"type": "frame", "t": round(time.time() - t0, 1), "poses": poses, "text": info})

    info = {"드론 수": f"{n:,}대", "학습 반복": "0회"}
    env.on_step = show
    ppo = PPO(env, steps_per_iter=32, log_std=-1.0)
    C.status(f"{backend}에서 드론 {n:,}대 준비 ({time.time() - t0:.0f}초). 학습 시작!")
    training, steps, t_train = True, 0, time.time()
    while True:
        for m in C.messages():
            if m["type"] == "quit":
                return
            if m["type"] != "control":
                continue
            if m["id"] == "train":
                training = bool(m["value"])
            elif m["id"] == "restart":
                ppo = PPO(env, steps_per_iter=32, log_std=-1.0); steps, t_train = 0, time.time()
                C.send({"type": "clear_charts"}); C.status("처음부터 다시 배웁니다")
            elif m["id"] == "watch":
                watch(env, ppo, show)
        if not training:
            time.sleep(0.05)
            show()
            continue
        before = env.reached
        s = ppo.iterate()
        steps += ppo.T * n
        it = ppo.iteration
        C.point("score", "점수", it, s["episode"])
        C.point("reach", "도달", it, env.reached - before)
        info.update({"학습 반복": f"{it}회", "연습한 걸음": f"{steps / 1e6:.1f}백만", "학습 시간": f"{time.time() - t_train:.0f}초",
                     "탐험 정도": f"{s['std']:.2f}"})


def watch(env, ppo, show, seconds=12):
    """The current policy without exploration noise, at real speed."""
    C.status("지금 실력: 연습 없이 실제 속도로 비행")
    obs = env.reset()
    pace = C.Pacer()
    for _ in range(int(seconds / DT)):
        obs, *_ = env.step(ppo.net.act(obs, deterministic=True))
        pace.tick(DT)
    ppo.obs = env.reset()
    C.status("다시 학습합니다")


if __name__ == "__main__":
    main()
