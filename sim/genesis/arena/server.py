"""Genesis arena: a menu of experiences (drones, a self-driving car, robots that learn), one running at a time.

    python -m arena.server [--backend gpu|cuda|cpu] [--host 127.0.0.1] [--port 8770]      (from sim/genesis/)

The page (web/arena.html) connects over a WebSocket, picks an experience, and watches it: the 3D scene, charts,
camera pictures. Each experience runs in its own process (python -m arena.<name>), so switching starts clean and
a crash in one does not take the server down. Every page sees the same run: it is a class demo, not one per user.

WebSocket ws://HOST:PORT/ (JSON):
  server -> {"type":"menu", items: [{name, title, about, gpu}], running: name|null, backend}
  server -> whatever the experience sends (arena/common.py lists the messages), and {"type":"ended", name, code}
  server -> {"type":"viewers", n} (pages connected), {"type":"controls", values} (a page moved a control: all show it)
  client -> {"type":"learn", name, episodes, epochs?}    imitation learning (arena/learn.py), one job at a time on the
  server -> {"type":"learn_queued", position} | learn_progress | learn_done {model} | learn_error   GPU; only to that page
  client -> {"type":"start", name} | {"type":"stop"} | {"type":"control", id, value} | {"type":"keys", keys}
HTTP  /health, /meshes/<file>.stl (the SO-101's meshes, when the URDF is there)
"""
import argparse
import asyncio
import json
import os
import sys

import websockets
from websockets.datastructures import Headers
from websockets.http11 import Response

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)                       # sim/genesis

MENU = [
    {"name": "drone_pid", "title": "드론 조종사 되기", "gpu": False,
     "about": "프로펠러 네 개의 힘만으로 드론을 띄웁니다. PID 제어기의 값을 바꿔 가며 흔들림 없이 목표점에 멈추게 해 보세요."},
    {"name": "drone_learn", "title": "스스로 나는 법을 배우는 드론", "gpu": True,
     "about": "수천 대의 드론이 동시에 시행착오를 겪으며(강화학습) 목표점까지 날아가는 법을 배웁니다. 점수 그래프가 오르는 것을 지켜보세요."},
    {"name": "car_drive", "title": "자율주행 자동차", "gpu": False,
     "about": "카메라 하나로 차선을 따라 달리는 차입니다. 직접 운전하기 → 영상 처리로 자율주행 → 내 운전을 따라 배우는 인공지능까지."},
    {"name": "arm_learn", "title": "스스로 손을 뻗는 로봇 팔", "gpu": True,
     "about": "SO-101 로봇 팔 수천 대가 무작위 목표를 향해 손을 뻗으며 스스로 배웁니다. 학습 전과 후를 비교해 보세요."},
]


class Runner:
    def __init__(self, backend, broadcast):
        self.backend, self.broadcast = backend, broadcast
        self.proc, self.name, self.replay = None, None, []

    async def start(self, name):
        await self.stop()
        if name not in {m["name"] for m in MENU}:
            return
        env = {**os.environ, "ARENA_BACKEND": self.backend, "PYTHONUNBUFFERED": "1"}
        self.proc = await asyncio.create_subprocess_exec(
            sys.executable, "-m", f"arena.{name}", cwd=ROOT, env=env, limit=2 ** 24,
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=None)
        self.name, self.replay = name, []
        self.broadcast({"type": "started", "name": name})
        asyncio.create_task(self.pump(self.proc, name))

    async def pump(self, proc, name):
        while True:
            line = await proc.stdout.readline()
            if not line:
                break
            try:
                msg = json.loads(line)
            except json.JSONDecodeError:
                continue
            if msg.get("type") in ("scene", "point", "status", "controls"):
                self.replay.append(msg)          # a page that joins later gets the scene and the charts so far
                if len(self.replay) > 20000:
                    self.replay = self.replay[:1] + self.replay[-10000:]
            self.broadcast(msg)
        code = await proc.wait()
        if self.proc is proc:
            self.proc, self.name, self.replay = None, None, []
            self.broadcast({"type": "ended", "name": name, "code": code})

    def tell(self, msg):
        if self.proc and self.proc.stdin and not self.proc.stdin.is_closing():
            self.proc.stdin.write((json.dumps(msg) + "\n").encode())

    async def stop(self):
        p, self.proc = self.proc, None
        self.replay = []                         # a page that joins later must not see a finished run
        if p and p.returncode is None:
            p.terminate()
            try:
                await asyncio.wait_for(p.wait(), 5)
            except asyncio.TimeoutError:
                p.kill()
        self.name = None


class Learner:
    """Imitation-learning jobs from the pages: a queue, one job at a time, each in its own process (arena.learn)."""
    def __init__(self, backend):
        self.backend, self.queue, self.busy = backend, [], False

    async def submit(self, ws, req):
        self.queue.append((ws, req))
        for k, (w, _) in enumerate(self.queue):
            await self.say(w, {"type": "learn_queued", "position": k + (1 if self.busy else 0)})
        if not self.busy:
            asyncio.create_task(self.run())

    async def say(self, ws, msg):
        try:
            await ws.send(json.dumps(msg, separators=(",", ":")))
        except websockets.ConnectionClosed:
            pass

    async def run(self):
        self.busy = True
        while self.queue:
            ws, req = self.queue.pop(0)
            env = {**os.environ, "PYTHONUNBUFFERED": "1"}
            if self.backend == "cpu":
                env["CUDA_VISIBLE_DEVICES"] = ""
            proc = await asyncio.create_subprocess_exec(sys.executable, "-m", "arena.learn", cwd=ROOT, env=env, limit=2 ** 24,
                                                        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE)
            proc.stdin.write(json.dumps(req).encode())
            proc.stdin.close()
            done = False
            while True:
                line = await proc.stdout.readline()
                if not line:
                    break
                try:
                    msg = json.loads(line)
                except json.JSONDecodeError:
                    continue
                done = done or msg.get("type") in ("learn_done", "learn_error")
                await self.say(ws, msg)
            code = await proc.wait()
            if not done:
                await self.say(ws, {"type": "learn_error", "error": f"학습 프로세스가 끝났습니다 (코드 {code})"})
            for k, (w, _) in enumerate(self.queue):
                await self.say(w, {"type": "learn_queued", "position": k + 1})
        self.busy = False


async def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--backend", default="gpu", choices=["cpu", "gpu", "cuda", "amdgpu", "metal"])
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8770)
    args = ap.parse_args()

    clients = set()
    send_all = lambda msg: websockets.broadcast(clients, json.dumps(msg, separators=(",", ":")))
    runner = Runner(args.backend, send_all)
    learner = Learner(args.backend)

    mesh_dir = os.path.join(ROOT, "SO-ARM100", "Simulation", "SO101", "assets")
    meshes = {n: open(os.path.join(mesh_dir, n), "rb").read() for n in os.listdir(mesh_dir)} if os.path.isdir(mesh_dir) else {}

    def http_files(connection, request):
        if request.headers.get("Upgrade", "").lower() == "websocket":
            return None
        cors = [("Access-Control-Allow-Origin", "*")]
        name = request.path.split("?")[0].removeprefix("/meshes/")
        if name in meshes:
            return Response(200, "OK", Headers([("Content-Type", "model/stl"), ("Cache-Control", "max-age=86400"), *cors]), meshes[name])
        if request.path in ("/", "/health"):
            return Response(200, "OK", Headers([("Content-Type", "text/plain"), *cors]), b"WebRobot Genesis arena: open arena.html and connect with the ws(s):// address of this server\n")
        return Response(404, "Not Found", Headers(cors), b"not found\n")

    async def session(ws):
        clients.add(ws)
        send_all({"type": "viewers", "n": len(clients)})
        try:
            await ws.send(json.dumps({"type": "menu", "items": MENU, "running": runner.name, "backend": args.backend,
                                      "meshes": "/meshes/"}))
            for m in list(runner.replay):
                await ws.send(json.dumps(m, separators=(",", ":")))
            async for raw in ws:
                m = json.loads(raw)
                t = m.get("type")
                if t == "start":
                    await runner.start(m.get("name"))
                elif t == "stop":
                    await runner.stop()
                    send_all({"type": "ended", "name": None, "code": 0})
                elif t == "control":
                    runner.tell(m)
                    # every page shows the same run, so every page shows the moved slider too
                    echo = {"type": "controls", "values": {m.get("id"): m.get("value")}}
                    if runner.proc:
                        runner.replay.append(echo)
                    send_all(echo)
                elif t == "keys":
                    runner.tell(m)
                elif t == "learn":
                    eps = m.get("episodes") or []
                    if not eps or len(eps) > 200:
                        await ws.send(json.dumps({"type": "learn_error", "error": "시범이 없거나 너무 많아요 (1~200개)"}))
                    else:
                        await learner.submit(ws, {"name": str(m.get("name", "task"))[:40], "episodes": eps,
                                                  "epochs": max(50, min(3000, int(m.get("epochs", 400))))})
        finally:
            clients.discard(ws)
            send_all({"type": "viewers", "n": len(clients)})

    async with websockets.serve(session, args.host, args.port, max_size=2 ** 24, process_request=http_files):
        print(f"arena: ws://{args.host}:{args.port}/  backend {args.backend}", flush=True)
        await asyncio.Future()


if __name__ == "__main__":
    asyncio.run(main())
