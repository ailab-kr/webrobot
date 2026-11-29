"""스스로 손을 뻗는 로봇 팔: many SO-101 arms learn by reinforcement learning (PPO) to put the gripper tip on a target.

The policy sees the joint angles, the tip and the target, and nudges five joint goals each step. No inverse
kinematics is given to it: it discovers how the joints move the hand. The page shows four of the arms.
"""
import os
import sys
import time

import numpy as np
import torch

from . import common as C
from .ppo import PPO

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
from server import PAN_AXIS, urdf_visuals                     # noqa: E402  (sim/genesis/server.py)

URDF = os.path.join(HERE, "SO-ARM100", "Simulation", "SO101", "so101_new_calib.urdf")
JOINTS = ["shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll"]
TIP = torch.tensor([-0.0079, -0.000218, -0.0981])            # the jaw tips in gripper_link's frame (m), as in the lab
DT, EPISODE, SHOW, SPACING = 0.02, 150, 4, 0.7


def quat_rotate(q, v):
    w, x, y, z = q.unbind(-1)
    vx, vy, vz = v.unbind(-1)
    tx, ty, tz = 2 * (y * vz - z * vy), 2 * (z * vx - x * vz), 2 * (x * vy - y * vx)
    return torch.stack([vx + w * tx + y * tz - z * ty, vy + w * ty + z * tx - x * tz, vz + w * tz + x * ty - y * tx], -1)


class ArmEnv:
    obs_dim, act_dim, episode = 24, 5, EPISODE

    def __init__(self, gs, n):
        self.num_envs = n
        self.scene = gs.Scene(show_viewer=False, sim_options=gs.options.SimOptions(dt=DT, substeps=2),
                              rigid_options=gs.options.RigidOptions(enable_collision=False))
        self.scene.add_entity(gs.morphs.Plane())
        self.arm = self.scene.add_entity(gs.morphs.URDF(file=URDF, fixed=True, pos=tuple(-PAN_AXIS)))
        self.scene.build(n_envs=n)
        self.device = gs.device
        self.dofs = [self.arm.get_joint(j).dofs_idx_local[0] for j in JOINTS]
        self.arm.set_dofs_kp(np.array([60, 80, 60, 30, 15], dtype=np.float32), self.dofs)
        self.arm.set_dofs_kv(np.array([3, 4, 3, 1.5, 0.8], dtype=np.float32), self.dofs)
        lim = self.arm.get_dofs_limit(self.dofs)
        self.lo, self.hi = (l.to(self.device) for l in lim)
        if self.lo.dim() > 1:
            self.lo, self.hi = self.lo[0], self.hi[0]
        self.grip = self.arm.get_link("gripper_link").idx_local
        self.tip = TIP.to(self.device)
        z = lambda *s: torch.zeros(*s, device=self.device)
        self.goal, self.target, self.last_a, self.prev_d = z(n, 5), z(n, 3), z(n, 5), z(n)
        self.t = torch.zeros(n, dtype=torch.long, device=self.device)
        self.reached = 0
        self.d_sum, self.d_n = 0.0, 0         # the mean distance over the steps since the page last asked
        self.on_step = None

    def mean_distance(self):
        m = self.d_sum / max(1, self.d_n)
        self.d_sum, self.d_n = 0.0, 0
        return m

    def tip_pos(self):
        p = self.arm.get_links_pos()[:, self.grip] + torch.tensor(PAN_AXIS, device=self.device, dtype=torch.float32)
        q = self.arm.get_links_quat()[:, self.grip]
        return p + quat_rotate(q, self.tip.expand(len(q), 3))

    def new_target(self, idx):
        k = len(idx)
        r = torch.rand(k, device=self.device) * 0.16 + 0.14
        a = (torch.rand(k, device=self.device) - 0.5) * 2.0
        h = torch.rand(k, device=self.device) * 0.22 + 0.04
        self.target[idx] = torch.stack([r * torch.cos(a), r * torch.sin(a), h], -1)

    def reset_idx(self, idx):
        if len(idx) == 0:
            return
        q0 = (self.lo + self.hi) / 2
        self.goal[idx] = q0
        self.arm.set_dofs_position(q0.expand(len(idx), 5), self.dofs, envs_idx=idx, zero_velocity=True)
        self.new_target(idx)
        self.last_a[idx] = 0
        self.t[idx] = 0
        self.prev_d[idx] = (self.target[idx] - self.tip_pos()[idx]).norm(dim=-1)

    def obs(self):
        q = self.arm.get_dofs_position(self.dofs)
        tip = self.tip_pos()
        rel = self.target - tip
        return torch.cat([(q - self.lo) / (self.hi - self.lo) * 2 - 1, self.arm.get_dofs_velocity(self.dofs) * 0.1,
                          tip * 4, self.target * 4, rel * 10, self.last_a], -1), rel

    def reset(self):
        self.reset_idx(torch.arange(self.num_envs, device=self.device))
        return self.obs()[0]

    def step(self, a):
        self.goal = torch.clamp(self.goal + 0.06 * a, self.lo, self.hi)
        self.arm.control_dofs_position(self.goal, self.dofs)
        self.scene.step()
        self.t += 1
        obs, rel = self.obs()
        d = rel.norm(dim=-1)
        self.d_sum += float(d.mean()); self.d_n += 1
        hit = d < 0.015
        r = 20 * (self.prev_d - d) - 0.5 * d - 0.01 * (a - self.last_a).pow(2).sum(-1) + hit.float() * 2.0
        self.prev_d, self.last_a = d, a.clone()
        if hit.any():
            idx = hit.nonzero().squeeze(-1)
            self.reached += len(idx)
            self.new_target(idx)
            self.prev_d[idx] = (self.target[idx] - self.tip_pos()[idx]).norm(dim=-1)
        done = self.t >= EPISODE
        if done.any():
            self.reset_idx(done.nonzero().squeeze(-1))
            obs = self.obs()[0]
        if self.on_step:
            self.on_step()
        return obs, r, done, {}


def main():
    gs, backend = C.init_genesis()
    n = int(os.environ.get("ARENA_ENVS", 2048 if backend != "cpu" else 32))
    t0 = time.time()
    env = ArmEnv(gs, n)
    visuals = urdf_visuals(URDF)
    links = [l.name for l in env.arm.links]
    offsets = np.array([[0, (i - (SHOW - 1) / 2) * SPACING, 0] for i in range(SHOW)])
    colors = ["#ffb74d", "#4fc3f7", "#aed581", "#f48fb1"]
    objects = []
    for i in range(SHOW):
        for ln in links:
            objects.append({"id": f"a{i}_{ln}", "shape": "stl", "base": "meshes/", "visuals": visuals.get(ln, []), "color": colors[i]})
        objects.append({"id": f"t{i}", "shape": "sphere", "size": 0.015, "color": "#ff1744"})
    C.send({"type": "scene", "title": "스스로 손을 뻗는 로봇 팔", "objects": objects,
            "camera": {"pos": [0.9, -1.6, 0.9], "lookat": [0.1, 0, 0.12]},
            "controls": [{"id": "train", "kind": "toggle", "label": "학습하기 (끄면 일시정지)", "value": True},
                         {"id": "watch", "kind": "button", "label": "▶ 지금 실력 보기 (실제 속도)"},
                         {"id": "restart", "kind": "button", "label": "↺ 처음부터 다시 배우기"}],
            "charts": [{"id": "dist", "title": "손끝과 목표 사이 평균 거리 (cm)", "series": ["거리"], "x": "학습 반복"},
                       {"id": "reach", "title": "반복마다 목표에 닿은 횟수", "series": ["도달"], "x": "학습 반복"}],
            "about": f"로봇 팔 {n:,}대가 동시에 연습합니다. 빨간 공(목표)에 집게 끝을 대면 점수를 받아요. 처음엔 팔을 아무렇게나 휘두르지만 "
                     "점점 곧장 목표로 손을 뻗게 됩니다. 역기구학 공식을 알려 주지 않았는데도요!"})

    frame = C.Every(15)
    info = {"로봇 팔 수": f"{n:,}대", "학습 반복": "0회"}

    def show():
        if not frame():
            return
        lp = C.tensor(env.arm.get_links_pos()[:SHOW]) + PAN_AXIS
        lq = C.tensor(env.arm.get_links_quat()[:SHOW])
        tg = C.tensor(env.target[:SHOW])
        poses = {}
        for i in range(SHOW):
            for k, ln in enumerate(links):
                poses[f"a{i}_{ln}"] = C.pose(lp[i, k] + offsets[i] - PAN_AXIS, lq[i, k])
            poses[f"t{i}"] = C.pose(tg[i] + offsets[i], (1, 0, 0, 0))
        C.send({"type": "frame", "t": round(time.time() - t0, 1), "poses": poses, "text": info})

    env.on_step = show
    ppo = PPO(env, steps_per_iter=24, hidden=(256, 128))
    C.status(f"{backend}에서 로봇 팔 {n:,}대 준비 ({time.time() - t0:.0f}초). 학습 시작!")
    training, t_train = True, time.time()
    while True:
        for m in C.messages():
            if m["type"] == "quit":
                return
            if m["type"] != "control":
                continue
            if m["id"] == "train":
                training = bool(m["value"])
            elif m["id"] == "restart":
                ppo = PPO(env, steps_per_iter=24, hidden=(256, 128)); t_train = time.time()
                C.send({"type": "clear_charts"}); C.status("처음부터 다시 배웁니다")
            elif m["id"] == "watch":
                C.status("지금 실력: 연습 없이 실제 속도로")
                obs, pace = env.reset(), C.Pacer()
                for _ in range(int(8 / DT)):
                    obs, *_ = env.step(ppo.net.act(obs, deterministic=True)); pace.tick(DT)
                ppo.obs = env.reset()
                C.status("다시 학습합니다")
        if not training:
            time.sleep(0.05); show()
            continue
        before = env.reached
        s = ppo.iterate()
        dist = env.mean_distance() * 100
        C.point("dist", "거리", ppo.iteration, dist)
        C.point("reach", "도달", ppo.iteration, env.reached - before)
        info.update({"학습 반복": f"{ppo.iteration}회", "학습 시간": f"{time.time() - t_train:.0f}초", "탐험 정도": f"{s['std']:.2f}",
                     "평균 거리": f"{dist:.1f} cm"})


if __name__ == "__main__":
    main()
