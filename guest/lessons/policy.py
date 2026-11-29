"""policy.py: run a policy that the GPU server learned from your demonstrations, here in the browser's Linux.

The model file (~/ws/models/<task>.json) holds a small network's weights; numpy runs it, 10 times a second or so,
next to the robot (no network needed while it runs). See sim/genesis/arena/learn.py for how it is trained.

    from policy import load, demos
    pol = load("wave")                 # the trained network; load("wave", untrained=True) = the same one before learning
    goal = pol.act(angles, progress)   # six joint angles now (degrees) + 0..1 through the motion -> the next goals
"""
import base64
import glob
import json
import os

import numpy as np

from so101 import JOINTS

HOME = os.path.expanduser("~/ws")
DATA, MODELS = os.path.join(HOME, "data"), os.path.join(HOME, "models")


class Policy:
    def __init__(self, model, untrained=False):
        self.meta = {k: v for k, v in model.items() if k not in ("layers", "untrained")}
        self.scale = float(model.get("scale", 90.0))
        layers = model["untrained"] if untrained else model["layers"]
        self.layers = []
        for L in layers:
            w = np.frombuffer(base64.b64decode(L["w"]), dtype="<f4").reshape(L["shape"])
            b = np.frombuffer(base64.b64decode(L["b"]), dtype="<f4")
            self.layers.append((w, b))
        self.hz = float(model.get("hz", 10))
        self.steps = int(model.get("steps", 60))

    def act(self, angles, progress):
        """angles: dict or list of six degrees; progress: 0..1. Returns {joint: degrees} to aim for next."""
        q = np.array([angles[n] for n in JOINTS] if isinstance(angles, dict) else angles, dtype=np.float32)
        p = float(progress)
        x = np.concatenate([q / self.scale, [p, np.sin(2 * np.pi * p), np.cos(2 * np.pi * p)]]).astype(np.float32)
        for k, (w, b) in enumerate(self.layers):
            x = w @ x + b
            if k < len(self.layers) - 1:
                x = np.tanh(x)
        return {n: float(v) * self.scale for n, v in zip(JOINTS, x)}


def load(task, untrained=False):
    path = os.path.join(MODELS, f"{task}.json")
    if not os.path.exists(path):
        raise SystemExit(f"{path} 가 없어요. 레슨 14로 시범을 녹화하고, 위쪽 '🧠 GPU 학습'으로 학습한 뒤 다시 실행하세요.")
    with open(path) as f:
        return Policy(json.load(f), untrained)


def demos(task):
    """The recorded demonstrations of a task (lesson 14), oldest first."""
    out = []
    for p in sorted(glob.glob(os.path.join(DATA, task, "ep_*.json"))):
        with open(p) as f:
            out.append(json.load(f))
    return out
