"""WebRobot <-> Genesis World: the SO-101's servos, driven by a physics simulation.

The browser keeps the Feetech bus (web/physics-port.mjs answers the guest's packets byte for byte, as the simulator
does); only the servo motion comes from here. Over a WebSocket the page sends what the guest wrote (goal positions,
torque on or off) and gets back what physics did (present positions, the pose of every link, the cube). So the same
Python program a student runs against the simulator or a real arm runs here unchanged, and meets gravity, contact,
friction and a gripper that must really hold the cube.

    python server.py --urdf PATH/so101_new_calib.urdf [--backend cpu|gpu|cuda|amdgpu|metal] [--port 8765]

Genesis 1.5's backends are cpu, cuda (NVIDIA), amdgpu (AMD ROCm, experimental, needs a ROCm build of PyTorch) and
metal (Apple); gpu picks the first available. It has no Vulkan backend, and its kernels need zero-copy with PyTorch,
which Quadrants does not offer on Vulkan.

WebSocket ws://HOST:PORT/ (JSON):
  server -> {"type":"hello", backend, dt, joints, links: {name: [{mesh, xyz, rpy}]}, cube: {size}}
  server -> {"type":"state", t, rtf, pos: [6 steps], links: {name: [x,y,z,qw,qx,qy,qz]}, cube: [x,y,z,qw,qx,qy,qz]}
            positions in cm in the robot frame WebRobot uses (origin on the base's pan axis, x forward, z up)
  client -> {"type":"cmd", goal: [6 steps], torque: [6 0/1]}      what the guest wrote to the servos
  client -> {"type":"reset"}                                     the arm home, the cube back on its spot
HTTP  http://HOST:PORT/meshes/<file>.stl (same port)           the URDF's meshes, for the page to draw

One port for both, so a single tunnel or reverse proxy (https/wss) is enough, e.g.:
    cloudflared tunnel --url http://localhost:8765    ->  wss://<name>.trycloudflare.com in the page
"""
import argparse
import asyncio
import json
import math
import os
import time
import xml.etree.ElementTree as ET

import numpy as np
import genesis as gs
import websockets
from websockets.datastructures import Headers
from websockets.http11 import Response

JOINTS = ["shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll", "gripper"]
# WebRobot's angles (guest/lessons/so101.py: 0 degrees = step 2048) -> this URDF's ("new calibration": the middle of
# each joint's range). Measured by posing the model in Genesis: urdf = sign * ours + offset (degrees).
CALIB = {
    "shoulder_pan": (-1, 0.0),       # positive pan turns left (+y) in WebRobot, right in the URDF
    "shoulder_lift": (1, -13.96),    # WebRobot 0 = upper arm straight up; the URDF's 0 leans 14 degrees forward
    "elbow_flex": (1, 16.2),         # WebRobot 0 = forearm at right angles to the upper arm
    "wrist_flex": (1, -5.0),         # WebRobot 0 = gripper in line with the forearm
    "wrist_roll": (1, 0.0),
    "gripper": (1, 0.0),             # 0 = closed
}
PAN_AXIS = np.array([0.0388353, 0.0, 0.0])      # m, in the URDF base frame: WebRobot's robot origin
CUBE_SIZE = 0.025                                # m
CUBE_AT = (0.141, 0.141)                         # m, WebRobot robot frame: lesson 6's CUBE (14.1, 14.1) cm

def steps_to_rad(name, steps):
    s, off = CALIB[name]
    return math.radians(s * (steps - 2048) * 360 / 4096 + off)

def rad_to_steps(name, rad):
    s, off = CALIB[name]
    return round(2048 + (math.degrees(rad) - off) / s * 4096 / 360)

def urdf_visuals(path):
    """link name -> [{mesh, xyz, rpy}] for every visual mesh in the URDF."""
    out = {}
    for link in ET.parse(path).getroot().iter("link"):
        vis = []
        for v in link.iter("visual"):
            o, m = v.find("origin"), v.find("geometry/mesh")
            if m is None:
                continue
            vis.append({"mesh": os.path.basename(m.get("filename")),
                        "xyz": [float(x) for x in (o.get("xyz") if o is not None else "0 0 0").split()],
                        "rpy": [float(x) for x in (o.get("rpy") if o is not None else "0 0 0").split()]})
        out[link.get("name")] = vis
    return out


class World:
    def __init__(self, urdf, backend, dt=0.01):
        gs.init(backend=getattr(gs, backend), logging_level="warning")
        self.dt = dt
        self.scene = gs.Scene(show_viewer=False, sim_options=gs.options.SimOptions(dt=dt, substeps=4),
                              rigid_options=gs.options.RigidOptions(enable_collision=True))
        self.scene.add_entity(gs.morphs.Plane())
        # decompose_robot_error_threshold: Genesis turns each robot mesh into ONE convex hull by default, and the hull
        # of the gripper body fills the space between the jaws, so nothing can ever be gripped. Split into convex
        # parts (CoACD, as Genesis does for objects) the jaws keep their gap. The first build takes longer (cached).
        self.arm = self.scene.add_entity(gs.morphs.URDF(file=urdf, fixed=True, pos=tuple(-PAN_AXIS),
                                                        decompose_robot_error_threshold=0.15))
        self.cube = self.scene.add_entity(gs.morphs.Box(size=(CUBE_SIZE,) * 3, pos=(*CUBE_AT, CUBE_SIZE / 2)),
                                          material=gs.materials.Rigid(friction=1.5, rho=400))
        self.scene.build()
        self.dofs = [self.arm.get_joint(n).dofs_idx_local[0] for n in JOINTS]
        # an STS3215 as a stiff PD position servo with a torque limit; torque off = a back-drivable gearbox
        self.kp_on = np.array([60, 80, 60, 30, 15, 15], dtype=np.float32)
        self.kv_on = np.array([3, 4, 3, 1.5, 0.8, 0.8], dtype=np.float32)
        self.kp_off = self.kp_on * 0.15
        self.force = np.array([3.0, 3.0, 3.0, 2.0, 1.5, 1.5], dtype=np.float32)     # N m, near an STS3215 at 12 V
        self.arm.set_dofs_force_range(-self.force, self.force, self.dofs)
        self.torque = [0] * 6
        self.goal = [2048] * 6
        self.home = np.array([steps_to_rad(n, 2048) for n in JOINTS], dtype=np.float32)
        self.reset()
        self.t = 0.0

    def reset(self):
        self.arm.set_dofs_position(self.home, self.dofs)
        self.cube.set_pos(np.array([*CUBE_AT, CUBE_SIZE / 2]))
        self.cube.set_quat(np.array([1.0, 0, 0, 0]))
        self.goal = [2048] * 6
        self.apply()

    def apply(self):
        on = np.array(self.torque, dtype=bool)
        self.arm.set_dofs_kp(np.where(on, self.kp_on, self.kp_off), self.dofs)
        self.arm.set_dofs_kv(np.where(on, self.kv_on, self.kv_on * 0.5), self.dofs)
        target = np.array([steps_to_rad(n, g) for n, g in zip(JOINTS, self.goal)], dtype=np.float32)
        self.arm.control_dofs_position(target, self.dofs)

    def command(self, goal, torque):
        changed = list(torque) != self.torque
        self.goal, self.torque = [int(g) for g in goal], [int(x) for x in torque]
        if changed:
            # torque switching off: the gearbox holds where the arm is now, not the last goal
            q = self.arm.get_dofs_position(self.dofs).cpu().numpy()
            self.goal = [g if on else rad_to_steps(n, float(qi)) for n, g, on, qi in zip(JOINTS, self.goal, self.torque, q)]
        self.apply()

    def step(self, n):
        for _ in range(n):
            self.scene.step()
        self.t += n * self.dt

    def state(self):
        q = self.arm.get_dofs_position(self.dofs).cpu().numpy()
        pose = lambda e: [round(float(v), 5) for v in (*(e.get_pos().cpu().numpy() * 100), *e.get_quat().cpu().numpy())]
        return {"pos": [rad_to_steps(n, float(v)) for n, v in zip(JOINTS, q)],
                "links": {l.name: pose(l) for l in self.arm.links},
                "cube": pose(self.cube)}


async def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--urdf", required=True)
    ap.add_argument("--backend", default="cpu", choices=["cpu", "gpu", "cuda", "amdgpu", "metal"])
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--hz", type=float, default=30, help="state messages per second")
    args = ap.parse_args()

    t0 = time.time()
    world = World(args.urdf, args.backend)
    print(f"genesis: SO-101 ready on {args.backend} in {time.time() - t0:.1f} s", flush=True)
    visuals = urdf_visuals(args.urdf)

    # the meshes, as plain HTTP on the WebSocket's own port, with CORS (the page is on another origin)
    mesh_dir = os.path.join(os.path.dirname(os.path.abspath(args.urdf)), "assets")
    meshes = {n: open(os.path.join(mesh_dir, n), "rb").read() for n in os.listdir(mesh_dir) if n.lower().endswith(".stl")}
    def http_files(connection, request):
        if request.headers.get("Upgrade", "").lower() == "websocket":
            return None                                  # a WebSocket: carry on
        name = request.path.split("?")[0].removeprefix("/meshes/")
        cors = [("Access-Control-Allow-Origin", "*")]
        if name in meshes:
            return Response(200, "OK", Headers([("Content-Type", "model/stl"), ("Cache-Control", "max-age=86400"), *cors]), meshes[name])
        if request.path in ("/", "/health"):
            return Response(200, "OK", Headers([("Content-Type", "text/plain"), *cors]), b"WebRobot Genesis server: open lab.html and connect with the ws(s):// address of this server\n")
        return Response(404, "Not Found", Headers(cors), b"not found\n")

    clients = set()
    hello = {"type": "hello", "backend": args.backend, "dt": world.dt, "joints": JOINTS, "links": visuals,
             "meshes": "/meshes/", "cube": {"size": CUBE_SIZE * 100}}

    async def session(ws):
        clients.add(ws)
        try:
            await ws.send(json.dumps(hello))
            async for raw in ws:
                m = json.loads(raw)
                if m.get("type") == "cmd":
                    world.command(m["goal"], m["torque"])
                elif m.get("type") == "reset":
                    world.reset()
        finally:
            clients.discard(ws)

    async def physics():
        # real time: as many steps as the wall clock moved, then the state to every page
        last, sent, rtf = time.perf_counter(), 0.0, 1.0
        while True:
            now = time.perf_counter()
            n = max(1, min(10, round((now - last) / world.dt)))
            c0 = time.perf_counter(); world.step(n); cost = time.perf_counter() - c0
            rtf = 0.9 * rtf + 0.1 * (n * world.dt / max(cost, 1e-6))
            last += n * world.dt
            if now - sent >= 1 / args.hz and clients:
                sent = now
                msg = json.dumps({"type": "state", "t": round(world.t, 3), "rtf": round(min(rtf, 999), 1), **world.state()})
                websockets.broadcast(clients, msg)
            await asyncio.sleep(max(0.0, last + world.dt - time.perf_counter()))

    async with websockets.serve(session, args.host, args.port, max_size=2**20, process_request=http_files):
        print(f"genesis: ws://{args.host}:{args.port}/  (meshes on the same port: /meshes/)", flush=True)
        await physics()


if __name__ == "__main__":
    asyncio.run(main())
