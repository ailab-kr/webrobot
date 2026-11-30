# Physics lab: WebRobot on Genesis World

[`server.py`](server.py) runs an SO-101 in [Genesis World](https://github.com/Genesis-Embodied-AI/genesis-world), a
physics simulator. The page [`lab.html`](https://ailab-kr.github.io/webrobot/lab.html) connects to it.

**How it works.** The browser still answers the Feetech bus byte for byte, as the simulator does
([`web/physics-port.mjs`](../../web/physics-port.mjs)). Only the servo motion comes from Genesis: 50 times a second the
page sends what the guest's program wrote (goal positions, torque on or off) and gets back what physics did. So a
lesson or a student's file runs unchanged against the simulator, against Genesis or against a real arm.

```
student's Python ─▶ /dev/ttyACM0 ─▶ bridge ─▶ PhysicsSerialPort ──WebSocket──▶ server.py (Genesis: gravity, contact,
(Linux in the tab)                            (Feetech bus in JS)  ◀── present positions, link poses, the cube ──┘  friction, PD servos)
```

## Run it

Linux (or WSL2) with Python 3.12 to 3.14. Everything installs inside this folder (`.venv`, `SO-ARM100`, about 3.5 GB
with the CPU build of PyTorch):

```sh
sh sim/genesis/setup.sh                 # once: venv, PyTorch (CPU), genesis-world, the SO-101 URDF and meshes
sh sim/genesis/run.sh                   # ws://localhost:8765 (the meshes on the same port)
```

Then open `lab.html` (on the dev server `http://localhost:8090/lab.html`, or the
[published page](https://ailab-kr.github.io/webrobot/lab.html)) and press **⚡ 연결하고 시작**.

On an NVIDIA GPU (Linux or WSL2), install the CUDA build once and start both servers (this lab and the
[arena](arena/README.md)) in the background:

```sh
TORCH=cu128 sh sim/genesis/setup.sh     # once (about 8.7 GB with CUDA PyTorch)
sh sim/genesis/gpu.sh start 0           # GPU index; lab ws://127.0.0.1:8765, arena ws://127.0.0.1:8770
sh sim/genesis/gpu.sh status            # or: stop
```

Options: `--backend cpu|gpu|cuda|amdgpu|metal` and `--host 0.0.0.0` for other machines. `TORCH=rocm6.4 sh setup.sh` installs
a ROCm build of PyTorch instead of the CPU build (needed for `amdgpu`).

**Backends.** Genesis 1.5 runs on `cpu`, `cuda` (NVIDIA), `amdgpu` (AMD ROCm on Linux, marked experimental) and `metal`
(Apple). It has no Vulkan backend. Its compiler, Quadrants, does run on Vulkan (checked on a Radeon 780M under Windows),
but Genesis shares its arrays with PyTorch without copying, and Quadrants does not offer that on Vulkan: forcing it
stops with "Zero-copy not available for arch=vulkan". So an AMD GPU needs Linux with ROCm and a ROCm build of PyTorch,
on a GPU that ROCm supports.

**From another computer** (for example the published page on a laptop, the server on a lab PC): the page is HTTPS, so
it needs `wss://`. Browsers block plain `ws://` from HTTPS pages, and Chrome asks before a public site may reach
`localhost` or the local network. A tunnel gives the server an HTTPS address in one command, because the WebSocket
and the meshes share one port:

```sh
cloudflared tunnel --url http://localhost:8765     # prints https://<name>.trycloudflare.com
```

Then use `wss://<name>.trycloudflare.com` in the page, or open
`https://ailab-kr.github.io/webrobot/lab.html?server=wss://<name>.trycloudflare.com`. Anyone with that address can
drive the simulated arm while the tunnel runs; close it when the class ends. A reverse proxy with a certificate (Caddy,
nginx) does the same for a permanent server.

## What is modelled

- **Robot.** The SO-101 follower from [TheRobotStudio/SO-ARM100](https://github.com/TheRobotStudio/SO-ARM100)
  (`Simulation/SO101/so101_new_calib.urdf`, Apache-2.0). The base is fixed with its pan axis at the origin, as in
  WebRobot's robot frame.
- **Servos.** PD position control with a torque limit near an STS3215 at 12 V. With torque off, the gearbox is modelled
  as weak holding, so the arm sags a little under gravity and can be moved by hand (the sliders).
- **Angles.** WebRobot's convention (0° = step 2048; lift 0 = upper arm up; elbow 0 = forearm at right angles) differs
  from the URDF's "new calibration" (0 = middle of each range). `CALIB` in `server.py` maps one to the other. The
  offsets were measured by posing the model in Genesis.
- **Cube.** A 2.5 cm, light, high-friction cube on lesson 6's spot (14.1, 14.1) cm. `↺ 물리 초기화` puts the arm and
  the cube back.

## Measured (this repo's dev PC: Ryzen 7 H 255, WSL2, CPU backend)

| | |
|---|---|
| install | torch 2.15.0+cpu, genesis-world 1.5.0, Python 3.14 |
| scene build | 45 s the first time (kernel compile), then about 6 to 20 s |
| speed | about 6× real time (one arm, one cube, dt 10 ms, 4 substeps) |
| many arms at once (Windows, CPU) | 64 arms: 12,300 arm-steps/s (1.9× real time); 512 arms: 14,500 arm-steps/s (0.3×) |
| tracking | under 0.5° from the goal after 2 s, torque on |

## Measured (NVIDIA: RTX 5070 Ti 16 GB, Core Ultra 7 270K Plus, WSL2, `cuda` backend)

| | |
|---|---|
| install | torch 2.11.0+cu128, genesis-world 1.5.0, `.venv` 8.7 GB |
| SO-101 lab ready | 66 s the first time after the convex decomposition change, 14 s before it (cached kernels) |
| GPU memory | about 0.8 GB (lab and arena together, idle) |
| one drone scene | build 46 s (first kernel compile), camera render 420 ms per 320×240 frame (offscreen, WSL) |
| many drones at once | 4,096 drones: about 2.19 million drone-steps/s |

## Geometry, and what does not work yet

The lab found that `guest/lessons/so101.py` used a simplified arm: the shoulder on the pan axis, and a 10 cm gripper.
It now uses the URDF's numbers: the shoulder 3.04 cm in front of the pan axis (`S`), and 15.94 cm from the wrist to
the gripper frame. Commanded through `ik()`, the simulated tip lands within a few mm of the target.

**Picking the cube works** (lesson 6 carries it to within about 1 cm of the pad), after two findings:

- Genesis turns each robot mesh into one convex hull by default (`decompose_robot_error_threshold` = inf). The hull
  of the gripper body filled the space between the jaws, so nothing could be gripped. `server.py` now asks for a
  convex decomposition (CoACD, threshold 0.15, as Genesis does for objects); the first build takes longer, then it is
  cached.
- An open gripper's gap is not at its tip: the moving jaw swings out, so the middle of the gap is about 2 cm further
  from the robot than the closed tip. Lesson 6 aims the tip 2 cm closer to the robot (`GAP`), and waits 0.5 s after
  closing (a servo reaches its goal after the command). A real SO-101 has the same geometry.

Not verified yet: the `amdgpu` and `metal` backends. `cpu` and `cuda` (above) were run. On the dev PC, `amdgpu` is not
available on Windows, and WSL has no driver for the GPU.
