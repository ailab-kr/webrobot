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

## Why

The hard part of a physical-AI class is the environment, not the robot. Students have to install Linux, get USB
serial working, then install Python and the robot software. With this project they open a web page, and the same
Linux commands and the same LeRobot code run in the tab.

## What works (2026-11-28)

| Step | Checked how | Result |
|---|---|---|
| Feetech protocol and a simulated SO-101 (6 × STS3215) | `npm test` | packets match the Feetech reference; 6-servo sync read at 764 Hz without Linux |
| Debian in unkernel, packages installed with apt and pip | Node | python3 3.13, pyserial 3.5, socat, feetech-servo-sdk; the second boot is ready in about 1 s (persistent data disk) |
| Serial bridge: Web Serial-shaped port ⇄ vsock ⇄ `/dev/ttyACM0` | `npm run test:bridge` | 6/6 servos found, all moved to their goals, 100/100 sync reads at 35 Hz |
| The page in a real browser (headless Chromium) | `npm run test:web` | boots, installs, bridges, and runs both programs. The control loop (`wave.py`) ran at 23 Hz with no misses. The arm drawing follows the guest's program. |

Raw round trip through the bridge: a ping takes 1.5 ms at the median and 3.2 ms at p99. A 6-servo sync read takes
2.4 ms and 4.3 ms. The loop rate is limited by Python running on unkernel's emulated aarch64 CPU, not by the bridge.

## Run it

You need Node ≥ 24 and Linux, macOS or WSL2.

```sh
npm install
npm start                      # http://localhost:8090/  (open it on localhost: the default Wisp proxy allows only that)
```

In Chrome or Edge:
1. Pick **simulator** or **real SO-101 (Web Serial)**.
2. Press **1** and wait. The first boot installs the packages, which takes about 2 minutes; later boots reuse
   them from IndexedDB.
3. Press **2** (`so101_check.py`) or **3** (`wave.py`).
4. Or type any Linux command, for example `ls -l /dev/ttyACM0`.

Tests:

```sh
npm test                       # protocol and simulator
npm run test:bridge            # Debian in unkernel (Node) + bridge + simulator
npx playwright install --with-deps chromium && npm run test:web   # the page in headless Chromium
```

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
- **LeRobot itself.** So far only its Feetech SDK has run, the same calls `FeetechMotorsBus` makes. The `lerobot`
  package pulls in PyTorch. Installing it in unkernel, and how slow it would be on the emulated CPU, is untested.
  The plan is to keep training and policy inference off the tab, on a classroom server.
- **Loop rate.** 23 Hz in the browser and 35 Hz in Node, against the 30 Hz or more that teleoperation wants.
  Several guest CPUs, or a compiled helper for the bus loop, may close the gap.
- **Browsers.** Only headless Chromium 159 was tested. Web Serial exists only in Chrome and Edge.
- **unkernel itself** is v0.2.0 (2026-11-27) and experimental. The version is pinned in `package.json`.

## Licence

MIT for this project's code. unkernel is GPL-2.0 (kernel) and MIT (SDK); Debian, Python, pyserial and the Feetech
SDK keep their own licences.
