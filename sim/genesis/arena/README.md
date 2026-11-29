# Genesis arena: drones, a self-driving car, robots that learn

[`server.py`](server.py) offers a menu of experiences built on [Genesis World](https://github.com/Genesis-Embodied-AI/genesis-world);
the page [`arena.html`](https://ailab-kr.github.io/webrobot/arena.html) connects to it, starts one, and draws what
it sends: the 3D scene, controls, charts and camera pictures. One experience runs at a time, in its own process,
and every connected page watches the same run (a class demo).

| experience | what students do | Genesis features |
|---|---|---|
| `drone_pid` 드론 조종사 되기 | tune a PID controller (P, I, D sliders, presets that oscillate or lag), move the target, fly a route, a gust | quadrotor dynamics (cf2x) |
| `drone_learn` 스스로 나는 법을 배우는 드론 | watch thousands of drones learn by PPO to fly to targets; pause, watch the current policy, restart | thousands of parallel worlds on the GPU |
| `car_drive` 자율주행 자동차 | drive with the arrow keys; switch to the vision driver (yellow-line tracing, P + D); record laps and train a small network that drives by imitation | a wheeled robot, a camera, contact |
| `arm_learn` 스스로 손을 뻗는 로봇 팔 | watch SO-101 arms learn by PPO to touch targets, with no inverse kinematics given | the SO-101 URDF, parallel worlds |

```sh
sh sim/genesis/setup.sh                      # once (TORCH=cu128 on an NVIDIA GPU), then pip install pillow
cd sim/genesis && python -m arena.server --backend gpu --port 8770
cloudflared tunnel --url http://localhost:8770          # for other computers: wss://<name>.trycloudflare.com
```

Then open `arena.html?server=wss://<name>.trycloudflare.com` (or `ws://localhost:8770` on the same machine).

**Adding an experience.** Write `arena/<name>.py` with a `main()` that sends a `scene` message, then `frame`,
`point`, `image` and `status` messages, and reads `control` and `keys` messages ([`common.py`](common.py) has the
protocol and helpers). Add it to `MENU` in `server.py`. The page needs no change.

**Measured.** On this repo's dev PC (CPU backend, WSL2): `drone_pid` and `car_drive` run in real time;
`drone_learn` with 256 drones goes from about 1 to 5-7 targets reached per iteration in two minutes; `arm_learn`
with 32 arms goes from 0 to about 30 per iteration in two minutes. On an RTX 5070 Ti, 4,096 drones step at about
2.2 million drone-steps per second. Camera pictures are rendered in software unless the user can open
`/dev/dri` (in WSL: the `render` and `video` groups), about 0.3-0.4 s for 320x240.

Not verified yet: the learning experiences on a GPU at full size, and how long they take to fly or reach well.
