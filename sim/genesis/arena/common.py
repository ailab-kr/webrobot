"""What every experience shares: talking to the arena server, and a few drawing helpers.

An experience is a separate process (python -m arena.<name>). It writes JSON lines to stdout and reads JSON lines
from stdin; the server relays them to and from every page that watches.

  experience -> {"type":"scene", title, about, objects: [{id, shape, size, color, ...}], controls: [...],
                 charts: [{id, title, series: [...]}], images: [{id, title}], keys: bool, camera: {pos, lookat}}
  experience -> {"type":"frame", t, poses: {id: [x,y,z, qw,qx,qy,qz]}, text: {...}}      metres, z up
  experience -> {"type":"point", chart, series, x, y}                                   a value on a chart
  experience -> {"type":"image", id, jpeg: <base64>}                                     a camera picture
  experience -> {"type":"status", text}                                                  one line for the page
  page -> {"type":"control", id, value}       a slider moved, a button pressed (value true), a select changed
  page -> {"type":"keys", keys: {up, down, left, right}}

Shapes: box (size [x,y,z]), sphere (size r), cylinder (size [r, h], along z), drone, mesh (url, scale).
"""
import base64
import io
import json
import os
import queue
import sys
import threading
import time

import numpy as np

_out = sys.stdout
sys.stdout = sys.stderr               # stray prints (Genesis logs) must not break the line protocol
_inbox = queue.Queue()


def _reader():
    for line in sys.stdin:
        try:
            _inbox.put(json.loads(line))
        except json.JSONDecodeError:
            pass
    _inbox.put({"type": "quit"})


threading.Thread(target=_reader, daemon=True).start()


def send(msg):
    _out.write(json.dumps(msg, separators=(",", ":")) + "\n")
    _out.flush()


def messages():
    """Everything the pages sent since the last call."""
    out = []
    while True:
        try:
            out.append(_inbox.get_nowait())
        except queue.Empty:
            return out


def status(text):
    send({"type": "status", "text": text})


def point(chart, series, x, y):
    if y is not None:
        send({"type": "point", "chart": chart, "series": series, "x": round(float(x), 3), "y": round(float(y), 4)})


def image(img_id, rgb, quality=70):
    """Send an HxWx3 uint8 picture as JPEG."""
    from PIL import Image
    buf = io.BytesIO()
    Image.fromarray(np.asarray(rgb, dtype=np.uint8)).save(buf, "JPEG", quality=quality)
    send({"type": "image", "id": img_id, "jpeg": base64.b64encode(buf.getvalue()).decode()})


def pose(pos, quat):
    return [round(float(v), 4) for v in (*pos, *quat)]


def tensor(x):
    """A Genesis tensor (or array) as numpy."""
    return x.detach().cpu().numpy() if hasattr(x, "detach") else np.asarray(x)


def init_genesis():
    import genesis as gs
    backend = os.environ.get("ARENA_BACKEND", "gpu")
    gs.init(backend=getattr(gs, backend), logging_level="warning")
    return gs, backend


class Pacer:
    """Keeps a loop near real time: call tick(sim_seconds) after stepping; it sleeps when ahead."""
    def __init__(self, speed=1.0):
        self.t0, self.sim, self.speed = time.perf_counter(), 0.0, speed

    def tick(self, dt):
        self.sim += dt
        ahead = self.sim / self.speed - (time.perf_counter() - self.t0)
        if ahead > 0:
            time.sleep(ahead)
        elif ahead < -0.5:                     # far behind (a slow machine): forget it
            self.t0 = time.perf_counter() - self.sim / self.speed


class Every:
    """True at most hz times a second."""
    def __init__(self, hz):
        self.dt, self.last = 1.0 / hz, 0.0

    def __call__(self):
        now = time.perf_counter()
        if now - self.last >= self.dt:
            self.last = now
            return True
        return False
