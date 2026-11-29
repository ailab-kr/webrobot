"""Behaviour cloning for the SO-101: learn a policy from recorded demonstrations (guest/lessons/14_record_demos.py).

The policy is a small network: (joint angles now, how far into the motion) -> joint goals one step later. It is
trained with noise added to the angles, so a robot that drifts off the demonstrated path is pulled back onto it,
which a plain replay cannot do. Trained here (on the GPU when there is one); the weights go back to the page and
run in the browser's Linux with numpy (guest/lessons/policy.py), next to the robot.

    python -m arena.learn < request.json > lines      (one JSON request in; JSON lines out: progress, then the model)
    request: {"name", "episodes": [{"hz", "states": [[6 deg]...], "actions": [[6 deg]...]}...], "epochs"?, "hidden"?}
    out:     {"type":"learn_progress", "epoch", "loss", "device"} ... {"type":"learn_done", "model": {...}}
"""
import base64
import json
import math
import sys
import time

import numpy as np
import torch

SCALE = 90.0          # degrees -> network units
FEATURES = 6 + 3      # six joint angles, then the motion's progress p as (p, sin 2 pi p, cos 2 pi p)


def features(states, p):
    p = np.asarray(p, dtype=np.float32)[:, None]
    return np.concatenate([np.asarray(states, dtype=np.float32) / SCALE, p, np.sin(2 * np.pi * p), np.cos(2 * np.pi * p)], 1)


def dataset(episodes):
    xs, ys = [], []
    for ep in episodes:
        s, a = np.asarray(ep["states"], dtype=np.float32), np.asarray(ep["actions"], dtype=np.float32)
        n = min(len(s), len(a))
        if n < 4:
            continue
        p = np.arange(n) / (n - 1)
        xs.append(features(s[:n], p))
        ys.append(a[:n] / SCALE)
    return np.concatenate(xs), np.concatenate(ys)


class Policy(torch.nn.Module):
    def __init__(self, hidden=128):
        super().__init__()
        self.net = torch.nn.Sequential(torch.nn.Linear(FEATURES, hidden), torch.nn.Tanh(),
                                       torch.nn.Linear(hidden, hidden), torch.nn.Tanh(), torch.nn.Linear(hidden, 6))

    def forward(self, x):
        return self.net(x)


def export(model, meta):
    """Weights as base64 float32 arrays (little endian), layer by layer: what policy.py reads with numpy."""
    layers = []
    for m in model.net:
        if isinstance(m, torch.nn.Linear):
            w, b = m.weight.detach().cpu().numpy().astype("<f4"), m.bias.detach().cpu().numpy().astype("<f4")
            layers.append({"shape": list(w.shape), "w": base64.b64encode(w.tobytes()).decode(), "b": base64.b64encode(b.tobytes()).decode()})
    return {"format": "webrobot-bc-1", "scale": SCALE, "act": "tanh", "layers": layers, **meta}


def train(req, emit):
    torch.manual_seed(0)
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    x, y = dataset(req["episodes"])
    epochs, hidden = int(req.get("epochs", 400)), int(req.get("hidden", 128))
    X, Y = torch.tensor(x, device=dev), torch.tensor(y, device=dev)
    model = Policy(hidden).to(dev)
    untrained = export(model, {})                          # the same network before any learning, for comparison
    opt = torch.optim.Adam(model.parameters(), lr=3e-3)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs)
    noise = 3.0 / SCALE                                    # +-3 degrees of drift in the joint inputs
    t0, loss = time.time(), None
    for ep in range(epochs):
        xi = X.clone()
        xi[:, :6] += torch.randn_like(xi[:, :6]) * noise
        loss = (model(xi) - Y).pow(2).mean()
        opt.zero_grad(); loss.backward(); opt.step(); sched.step()
        if ep % 10 == 0 or ep == epochs - 1:
            emit({"type": "learn_progress", "epoch": ep + 1, "epochs": epochs, "loss": round(loss.item() * SCALE * SCALE, 4),
                  "device": dev})
    steps = [min(len(e["states"]), len(e["actions"])) for e in req["episodes"]]
    meta = {"name": req.get("name", "task"), "hz": req["episodes"][0].get("hz", 10), "steps": int(round(sum(steps) / len(steps))),
            "episodes": len(steps), "samples": int(len(x)), "device": dev, "seconds": round(time.time() - t0, 2),
            "final_loss_deg2": round(loss.item() * SCALE * SCALE, 4)}
    model_json = export(model, meta)
    model_json["untrained"] = untrained["layers"]
    emit({"type": "learn_done", "model": model_json})


def main():
    req = json.loads(sys.stdin.read())
    out = sys.stdout

    def emit(m):
        out.write(json.dumps(m, separators=(",", ":")) + "\n")
        out.flush()
    try:
        train(req, emit)
    except Exception as e:                                 # say what went wrong, in one line, to the page
        emit({"type": "learn_error", "error": f"{type(e).__name__}: {e}"})
        sys.exit(1)


if __name__ == "__main__":
    main()
