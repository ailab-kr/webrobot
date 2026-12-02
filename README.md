# WebRobot

**Control real robots from a web browser. Linux, Python and LeRobot run in the tab, with no installation.**

**English** · [한국어](README.ko.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Status: prototype](https://img.shields.io/badge/status-prototype-orange.svg)

(Not a web crawler: "robot" here is a physical robot arm.)

WebRobot drives a LeRobot SO-101 arm from Linux running inside a browser tab, with nothing installed on the PC.

The page boots Debian on [unkernel](https://github.com/pithings/unkernel), which is Linux compiled to WebAssembly.
The arm's USB serial port, opened with Chrome's Web Serial API, appears in that Linux as `/dev/ttyACM0`. Unmodified
Linux programs (pyserial, the Feetech SDK that LeRobot uses) then drive the servos.

```
SO-101 ─USB─▶ Chrome (Web Serial) ─▶ bridge (JS) ─▶ vsock ─▶ socat ─▶ /dev/ttyACM0 ─▶ Python / LeRobot SDK
                                                     └ unkernel: Debian 13, Linux 7.3 in WebAssembly ┘
```

> **Status: prototype.** Everything below was checked against a **simulated** SO-101 (a byte-exact Feetech bus
> model): in Node, and in headless Chromium with the real page. It has **not been run with a physical arm** yet,
> and Web Serial needs a person to pick the device. See [Not verified yet](#not-verified-yet).

**Try it: <https://ailab-kr.github.io/webrobot/>** in Chrome or Edge: the landing page, where the 3D arm follows the
pointer. The app itself is [`app.html`](https://ailab-kr.github.io/webrobot/app.html); pick the simulator if no arm
is plugged in. For K-12 students there is a student edition with its own interface,
[`kids.html`](https://ailab-kr.github.io/webrobot/kids.html) (missions, big buttons, errors explained in plain
words), and a hands-on guide, [`learn.html`](https://ailab-kr.github.io/webrobot/learn.html). Both pages share
the engine in [`web/runtime.mjs`](web/runtime.mjs).

## Why

The hard part of a physical-AI class is the environment, not the robot. Students have to install Linux, get USB
serial working, then install Python and the robot software. With this project they open a web page, and the same
Linux commands and the same LeRobot code run in the tab.

It is not only for robot arms. Any USB serial device (an Arduino, an ESP32, a drone's flight controller) can be
picked in the page; it becomes `/dev/ttyACM0` in Linux at the chosen speed, for Python and Linux tools to use.

## Lessons

The page teaches step by step. Each lesson is a short Python program in [`guest/lessons/`](guest/lessons); it is
shown in an editor, can be changed and run again, and runs in the tab's Linux against the arm. A 3D view (three.js)
shows the arm, the gripper tip's path, and a cube to pick up.

| # | Lesson | What it teaches |
|---|---|---|
| 1 | Talk to a servo byte by byte | serial packets, checksum, hex, little-endian (pyserial only) |
| 2 | Read the pose | sensors, steps to degrees, sampling rate (move the arm or the sliders while it reads) |
| 3 | Move a joint | torque, goal position, interpolation, minimum-jerk vs linear profiles |
| 4 | Say hello | keyframe animation |
| 5 | Draw in the air | coordinates, inverse and forward kinematics (draws a heart, a star or a circle) |
| 6 | Pick and place | breaking a task into motions; the cube must end on the target pad |
| 7 | Teach and replay | demonstrations as data: how LeRobot collects datasets for imitation learning |
| 8 | LeRobot | the same arm through LeRobot's `SerialMotorsBus` |
| 9 | The robot show | all of it in five acts: keyframes, a dance from sine waves, a rainbow spiral and flower drawn with IK, a cube trick, a bow. `view()` steers the 3D view from Python |
| 10 | The GPU brain | balls light up and the arm touches them. With no IK formula, it tries all 12.6 million poses for each ball (forward kinematics) and takes the closest: a 15 s round with a numpy brain, then one with a GLSL shader on the GPU. The 3D view shows the balls and the score |

The lessons share [`so101.py`](guest/lessons/so101.py): degrees instead of servo steps, smooth moves, and `ik()`
/ `fk()` with the same geometry the 3D view is drawn with. With the simulator and torque off, the joint sliders
move the arm the way a hand moves a real one. **■ Stop** interrupts a lesson; the arm still returns to where it
started and torque is released. On a real arm, moving lessons ask first and keep each joint within ±25° of its
starting pose at half speed, since the simulator's angles are not a real arm's calibration.

### The GPU (lesson 10)

When the browser has WebGPU, the page boots Linux with unkernel's `vk` option: the guest gets a Vulkan 1.2
device, `kwvk (WebGPU)`, whose calls run on the page's WebGPU device (SPIR-V shaders are translated to WGSL). So
ordinary Linux GPU tools work in the tab. The image has the Vulkan loader, `glslangValidator`, and `gpu_run`
([`guest/tools/gpu_run.c`](guest/tools/gpu_run.c)), a small Vulkan program that runs one compute shader over
storage buffers. [`gpu.py`](guest/lessons/gpu.py) wraps it for Python: GLSL source and numpy arrays in, numpy arrays
out. Nothing GPU-related loads until a Vulkan program starts.

Lesson 10, measured: the time to search 12.6 million poses for one ball, and the balls touched in a 15 s round
(each touch also takes a 0.6 s move):

| Browser, GPU | plain Python (estimated) | numpy | GPU, whole call | of it, the shader | balls: numpy vs GPU |
|---|---|---|---|---|---|
| Chrome 158 on Windows, AMD Radeon 780M (integrated) | 257 s | 4.1 s | 0.05 s | 10 ms | 4 vs 23 |
| headless Chromium, SwiftShader (WebGPU on the CPU) | 268 s | 6.7 s | 0.9 s | 590 ms | 2–3 vs 11–12 |

The GPU finds the same closest poses as numpy. Each GPU thread takes one (shoulder pan, shoulder lift) pair and
loops over the rest, so there is no barrier or atomic to wait on. Compiling the shader takes about 1.4 s the first
time, before the clock starts, and is cached after that. The GPU's whole call is mostly starting `gpu_run` in the
emulated Linux. Without WebGPU the lesson says so and plays the numpy round only.

## What works (2026-11-28)

| Step | Checked how | Result |
|---|---|---|
| Feetech protocol and a simulated SO-101 (6 × STS3215) | `npm test` | packets match the Feetech reference; 6-servo sync read at 764 Hz without Linux |
| Debian in unkernel, packages installed with apt and pip | Node | python3 3.13, pyserial 3.5, socat, feetech-servo-sdk; the second boot is ready in about 1 s (persistent data disk) |
| Serial bridge: Web Serial-shaped port ⇄ vsock ⇄ `/dev/ttyACM0` | `npm run test:bridge` | 6/6 servos found, all moved to their goals, 100/100 sync reads at 35 Hz |
| The page in a real browser (headless Chromium) | `npm run test:web` | boots, bridges, and runs the programs. The control loop (`wave.py`) ran at 23 Hz with no misses. The arm drawing follows the guest's program. |
| Prebuilt image: Python, pyserial, socat, the Feetech SDK and LeRobot 0.7's motor layer installed | `npm run test:image` | boots with **no network**; first visit ready in about 5 s (was about 2 minutes) |
| LeRobot's own `SerialMotorsBus` (what its SO-101 follower uses), through the bridge | `npm run test:image`, button 4 | handshake with 6 motors, 20/20 sync reads at about 300 Hz |
| Served like a static host (no COOP/COEP headers, as on GitHub Pages) | `NO_COI=1 npm run test:web` | all of the above passes |
| The eight lessons against the simulator; `ik()` and `fk()` agree | `npm run test:lessons` | all run to the end; worst IK/FK error 1e-14 cm |
| The page's 3D view and lessons (headless Chromium) | `npm run test:web` | edited code runs; a double click runs once; sliders move the arm; the heart is drawn; the cube lands on the pad; ■ Stop parks the arm and releases torque |
| The GPU from Linux: WebGPU as Vulkan (2026-11-29) | `npm run test:web` (SwiftShader); Chrome on Windows with an AMD Radeon 780M | `vulkaninfo` shows `kwvk (WebGPU)`; lesson 10's shader finds the same poses as numpy, about 80× faster on the AMD GPU |
| The image's file owners and modes (2026-11-29) | `test/image.e2e.mjs` | `sudo` works for the user (the earlier image, unpacked on a Windows drive, had lost them) |

Raw round trip through the bridge: a ping takes 1.5 ms at the median and 3.2 ms at p99. A 6-servo sync read takes
2.4 ms and 4.3 ms. The loop rate is limited by Python running on unkernel's emulated aarch64 CPU, not by the bridge.

## Run it

Online: open <https://ailab-kr.github.io/webrobot/> in Chrome or Edge. Locally, or on a school's own server, you
need Node ≥ 24 and Linux, macOS or WSL2:

```sh
npm install
npm run build:image            # dist/webrobot.erofs (about 15 minutes; needs mkfs.erofs 1.7 or later)
npm start                      # http://localhost:8090/
```

Without `dist/webrobot.erofs` the page boots plain Debian and installs the packages over the network on the first
visit (about 2 minutes, through unkernel's default Wisp proxy, which accepts pages on localhost only). Web Serial
needs an `https://` address or `localhost`.

In Chrome or Edge:
1. Pick **simulator**, **real SO-101 (Web Serial)**, or **another USB serial device** and its speed.
2. Open a lesson in the explorer and press **▶ 실행** (F5). The first press starts Linux and connects the robot
   (a few seconds), then runs the file.
3. Watch the 3D view, change the code, run it again. Make your own files under **내 파일**.
4. Or type any Linux command in the terminal; it runs in `~/ws`, where your files are.

### The page, as an editor

- **Layout:** the 3D arm on the left, an editor on the right, the terminal below it. Drag the bars between them
  (or focus one and use the arrow keys; a double click resets). Sizes are remembered.
- **Editor:** CodeMirror 6 with Python highlighting, line numbers, auto-indent, bracket matching, search
  (Ctrl+F), completion, folding, and undo history per file. Tabs for open files.
- **Files:** lessons (edits are kept, marked with a dot, and **↺** restores the original) and **내 파일** (new,
  rename, delete, upload from the PC, download). Everything is saved in the browser and copied into the guest's
  `~/ws` before each run, so files can import each other and `so101`.
- **Running:** F5 or Ctrl+Enter runs, Shift+F5 stops. An error's traceback links to the line, and the editor
  marks it. The status bar shows the last run's result and time; finished lessons get a ✓.

Page options: `?net` gives the guest the network (for `pip install`), `?wisp=wss://…` picks the Wisp proxy,
`?debian` boots plain Debian.

### Letting Claude Code drive the page (MCP)

`tools/webrobot-mcp.mjs` is an MCP server. An MCP client such as Claude Code uses it to drive the WebRobot page open
in the browser: boot, run lessons and files, run commands, read the joints, take a picture of the 3D view and write
files.

```
Claude Code ──stdio (MCP)──▶ tools/webrobot-mcp.mjs ──WebSocket ws://127.0.0.1:8765──▶ app.html#mcp=PORT:TOKEN
```

1. Register it once. It needs no dependencies, only Node 18 or later:
   `claude mcp add -s user webrobot -- node /path/to/webrobot/tools/webrobot-mcp.mjs`
2. The `link` tool gives the page address (`…/app.html#mcp=8765:TOKEN`). Open it in Chrome on the same computer.
3. A badge at the bottom right shows the link. Its **끊기** (disconnect) button cuts it.

Tools:
- `link`, `status`, `boot` (sim / serial / serial2). A real arm boots only from a USB port this browser allowed
  before.
- `run_file`, `run_command`, `shell`, `stop`. With `wait_seconds`, a long run returns its output so far and keeps
  running.
- `read_joints`: reads the joints without touching the torque, and updates the 3D view.
- `screenshot`, `read_terminal`, `list_files`, `read_file`, `write_file`, `open_file`.

Safety:
- **On a real arm, every run, command and shell call asks the person at the page first** (allow or deny). No answer
  in 2 minutes counts as deny. The simulator does not ask.
- **The link is narrow.** The server listens on 127.0.0.1 only. It accepts only the public site and localhost pages,
  and only with the token. The token is kept in `~/.webrobot/mcp-token`; it sits after the `#`, so it is never sent to
  the web server.
- Settings: `WEBROBOT_MCP_PORT`, `WEBROBOT_MCP_URL` and `WEBROBOT_MCP_ORIGINS`.

Tests:

```sh
npm test                       # protocol and simulator
npm run test:bridge            # Debian in unkernel (Node) + bridge + simulator
npm run test:image             # the prebuilt image, offline, with LeRobot's SerialMotorsBus
npx playwright install --with-deps chromium && npm run test:web   # the page in headless Chromium
```

GitHub Pages is published by `.github/workflows/pages.yml`. The image is not kept in git: it is uploaded to the
GitHub release named in that workflow, and the workflow checks its SHA-256.

## How it works

- **`src/feetech.mjs`:** the Feetech SCS/STS packet format, the checksum, and an incremental parser.
- **`src/so101-sim.mjs`:** a simulated SO-101 with the shape of a Web Serial `SerialPort`. It has six servos with
  the STS3215 control table and moves toward the goal while torque is on.
- **`src/bridge.mjs`:** host side of the bridge.
  - It keeps one reader and one writer on the port, and forwards bytes over vsock.
  - In the guest, `socat` turns the vsock stream into a pty linked at `/dev/ttyACM0`. A holder process keeps the
    device open, so the connection is made once and programs can open and close the device freely.
  - An optional traffic tap lets the page draw the arm from the replies the guest reads.
- **Guest setup** (`GUEST_SETUP` in `src/bridge.mjs`):
  - Installs python3, pyserial and socat with apt, and LeRobot's Feetech SDK with pip.
  - Widens the Feetech SDK's 16 ms reply budget to 100 ms (`FEETECH_LATENCY_MS`) through a `.pth` hook, without
    changing any program. The SDK's own Python work, running emulated, takes tens of milliseconds and otherwise
    times out replies that did arrive.
- **`src/bus-client.mjs`:** a Feetech client in JavaScript, for direct control without Linux and for the tests.
- **`guest/`:** the programs that run inside Linux. `so101_check.py` finds the servos, moves them and measures
  the loop rate. `wave.py` runs a read-and-write control loop.
- **`web/editor.mjs`, `web/workspace.mjs`:** the editor (CodeMirror 6, served from this site through the page's
  import map, no bundler) and the student's files (localStorage, synced to `~/ws` in the guest).
- **`web/arm3d.mjs`:** the 3D view (three.js, served from this site, not a CDN). It renders only when something
  changes, so the emulated Linux keeps the CPU. **`web/lessons.mjs`:** the lesson list and texts.
- **`tools/build-image.mjs`:** builds the prebuilt image. It boots unkernel's Debian under Node, installs
  everything, copies the root file system out and packs it as erofs, like unkernel's own images.
- **`server.mjs`:** a dependency-free dev server. It serves pages cross-origin isolated, supports Range requests
  for the distro image, and serves the unkernel SDK.

## Not verified yet

- **A physical SO-101.** On a real arm, Web Serial adds the USB adapter's latency, and the arm's calibration and
  joint limits matter. What the programs do about that, checked on the simulator only (`npm run test:safety`):
  - Button 2 (`so101_check.py`) does not move a real arm: it pings and reads, and does not touch torque.
  - Button 3 (`wave.py`) asks first, then moves each joint at most ±150 steps (about 13°) around the pose the arm
    is in, not around a fixed position. The swing is cut to stay inside each servo's own position limits, grows from
    zero over the first second, and the servos get an acceleration limit. At the end the arm returns to its
    starting pose and torque is released. If the six joints cannot be read first, nothing is written.
  - Not covered: the simulator ignores the acceleration register, so the acceleration limit itself is untested;
    a commanded goal inside the servo's limits can still hit the table or the arm itself.
- **The rest of LeRobot.** Its motor layer runs (`lerobot` 0.7.0 installed without its dependencies, plus
  rustypot, draccus, huggingface_hub and numpy). PyTorch is not in the image, so policies, dataset recording and
  the `lerobot-*` commands that import it do not run yet. The plan is to keep training and policy inference off
  the tab, on a classroom server.
- **Loop rate.** 23 Hz in the browser and 35 Hz in Node, against the 30 Hz or more that teleoperation wants.
  Several guest CPUs, or a compiled helper for the bus loop, may close the gap.
- **Browsers.** Only headless Chromium 159 was tested. Web Serial exists only in Chrome and Edge.
- **The GPU on other machines.** Checked on one integrated AMD GPU (Windows, Chrome 158) and on SwiftShader.
  WebGPU is on by default in Chrome and Edge on Windows, macOS and ChromeOS; on Linux it may need a flag, and some
  old GPUs are blocklisted (`chrome://gpu` tells).
- **unkernel itself** is v0.2.0 (2026-11-27) and experimental. The version is pinned in `package.json`.

## Licence

MIT for this project's code. unkernel is GPL-2.0 (kernel) and MIT (SDK); Debian, Python, pyserial, the Feetech
SDK, LeRobot, three.js (MIT), CodeMirror (MIT) and the other packages in the prebuilt image keep their own licences. The 3D arm is
drawn from simple shapes in the SO-101's proportions, not from its CAD files.
