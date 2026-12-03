"""so101.py: a small, readable helper for the WebRobot lessons.

It talks to the SO-101's six Feetech STS3215 servos with the Feetech SDK (the layer LeRobot also uses), in
degrees instead of raw servo steps:

    from so101 import Arm
    with Arm() as arm:                       # torque on, safely (goal = present pose first)
        arm.move_to({"shoulder_pan": 30}, seconds=1.5)
    # leaving the block: back to the starting pose, torque off

Your own timing (dances, music): arm.stream(pose) sends one goal now, arm.play(poses, hz) plays a list at hz;
both limit how fast each goal changes. arm.limits() tells each joint's range and speed limits in degrees.

Angles: 0 degrees is servo step 2048 (the middle). 4096 steps = 360 degrees.

Geometry (centimetres) used by ik() and fk(), the same numbers the page's 3D view is drawn with. They are the SO-101
follower's, measured on its URDF (TheRobotStudio/SO-ARM100, so101_new_calib.urdf) posed in Genesis World:
    H  = 11.66  shoulder axis above the table     S  = 3.04  shoulder axis in front of the pan axis
    L1 = 11.6   shoulder -> elbow                 L2 = 13.5  elbow -> wrist
    L3 = 15.94  wrist axis -> gripper tip (the URDF's gripper frame, between the jaw tips)
At all zeros the upper arm points up, the forearm and gripper point forward: an "L".
Coordinates: x forward, y to the robot's left, z up; the pan axis is at x = y = 0.

On a real arm (the page sets WEBROBOT_REAL=1) it moves at half speed, and:
  - not calibrated: every joint stays within MAX_REAL_DEG of the pose it started in (absolute poses are not
    trusted: the real arm's step 2048 is not the simulator's 0 degrees);
  - calibrated (lesson 13 writes ~/.webrobot/calibration.json): angles follow the same convention as the
    simulator (the "L" pose is all zeros, the same directions), and each joint stays inside the range recorded
    by hand, a little inside its ends. The leader arm has its own calibration.
"""
import json
import math
import os
import signal          # imported here, not in __exit__: parking and torque-off must not depend on reading a file then
import sys
import time

import scservo_sdk as scs

JOINTS = ["shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll", "gripper"]
IDS = {name: k + 1 for k, name in enumerate(JOINTS)}
STEPS_PER_DEG = 4096 / 360
MIN_LIMIT, MAX_LIMIT, TORQUE, ACCEL, GOAL, PRESENT = 9, 11, 40, 41, 42, 56

H, S, L1, L2, L3 = 11.66, 3.04, 11.6, 13.5, 15.94
REAL = os.environ.get("WEBROBOT_REAL") == "1"
MAX_REAL_DEG = 25.0
CAL_MARGIN_DEG = 3.0        # a calibrated joint stops this far inside the ends recorded by hand
ACCEL_LIMIT = 50            # unit 100 steps/s^2 (50 = about 440 deg/s^2): the servos' own limit on a real arm, gentle
STREAM_MAX_DEG_S = 180.0 if REAL else 360.0   # stream()/play(): how fast a goal may change, per joint
CAL_PATH = os.path.expanduser("~/.webrobot/calibration.json")


def load_calibration():
    """{"follower": {joint: {"zero", "sign", "min", "max"}}, "leader": {...}} or {} (steps, from lesson 13)."""
    try:
        with open(CAL_PATH) as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def signed(v):
    """A position register as the servo means it: bit 15 is the sign (sign and magnitude, not two's complement).
    A motor whose Homing_Offset was set by another tool (LeRobot) reports a joint past its origin as negative:
    0x8000 | 950 is -950, not 33718."""
    return -(v & 0x7FFF) if v & 0x8000 else v


def unsigned(steps):
    """The other way, for Goal_Position: -950 -> 0x8000 | 950."""
    steps = int(steps)
    return (0x8000 | min(-steps, 0x7FFF)) if steps < 0 else min(steps, 0x7FFF)


def to_deg(steps):
    return (steps - 2048) / STEPS_PER_DEG


def to_steps(deg):
    return int(round(2048 + deg * STEPS_PER_DEG))


def smooth(s):
    """Minimum-jerk profile: 0 -> 1 with zero speed and zero acceleration at both ends."""
    return s * s * s * (10 - 15 * s + 6 * s * s)


# ---- kinematics ------------------------------------------------------------------------------------------
def fk(q):
    """Joint angles (degrees) -> gripper tip (x, y, z) in cm."""
    t1 = q["shoulder_lift"]
    t2 = t1 + 90 + q["elbow_flex"]
    t3 = t2 + q["wrist_flex"]
    s, c = lambda a: math.sin(math.radians(a)), lambda a: math.cos(math.radians(a))
    r = S + L1 * s(t1) + L2 * s(t2) + L3 * s(t3)
    z = H + L1 * c(t1) + L2 * c(t2) + L3 * c(t3)
    pan = math.radians(q["shoulder_pan"])
    return r * math.cos(pan), r * math.sin(pan), z


def ik(x, y, z, pitch=90.0):
    """Gripper tip at (x, y, z) cm -> joint angles in degrees (elbow up).

    pitch is the gripper's angle from straight up: 90 points it forward, 180 straight down.
    Raises ValueError when the point is out of reach.
    """
    pan = math.degrees(math.atan2(y, x))
    r = math.hypot(x, y)
    p = math.radians(pitch)
    wr, wz = r - L3 * math.sin(p), z - L3 * math.cos(p)          # the wrist, one gripper length back
    dx, dz = wr - S, wz - H                                        # from the shoulder axis
    c = (dx * dx + dz * dz - L1 * L1 - L2 * L2) / (2 * L1 * L2)   # law of cosines: the elbow angle
    if not -1.0 <= c <= 1.0:
        raise ValueError(f"({x:.1f}, {y:.1f}, {z:.1f}) cm is out of reach")
    b = -math.acos(c)                                              # elbow up: the forearm bends down
    a1 = math.atan2(dz, dx) - math.atan2(L2 * math.sin(b), L1 + L2 * math.cos(b))
    t1 = 90 - math.degrees(a1)                                     # upper arm, from vertical
    t2 = 90 - math.degrees(a1 + b)                                 # forearm, from vertical
    return {"shoulder_pan": pan, "shoulder_lift": t1, "elbow_flex": t2 - t1 - 90, "wrist_flex": pitch - t2}


# ---- the arm ---------------------------------------------------------------------------------------------
FOLLOWER, LEADER = "/dev/ttyACM0", "/dev/ttyACM1"     # the page bridges the follower first, the leader (if any) second


def retry(call, tries=5):
    """A Feetech call that answers (value..., comm_result, error): on a real USB bus a reply is lost now and then,
    so try again a few times before giving up."""
    for _ in range(tries):
        r = call()
        if r[-2] == scs.COMM_SUCCESS:
            return r
        time.sleep(0.005)
    return r


class Arm:
    def __init__(self, port=FOLLOWER):
        self.port = scs.PortHandler(port)
        self.pk = scs.PacketHandler(0)               # protocol 0: STS series
        if not os.path.exists(port):
            sys.exit(f"{port} 가 없습니다." + (" 리더 팔은 위쪽 '🦾 리더 팔 연결'로 먼저 연결하세요." if port == LEADER else ""))
        if not self.port.openPort():
            sys.exit(f"cannot open {port}")
        self.port.setBaudRate(1_000_000)
        self.reader = scs.GroupSyncRead(self.port, self.pk, PRESENT, 2)
        for i in IDS.values():
            self.reader.addParam(i)
        self.writer = scs.GroupSyncWrite(self.port, self.pk, GOAL, 2)
        self.home = None          # the pose (steps) the arm was in when torque came on
        self.goal = None          # the last goal written, in degrees
        self.reg_limits = {}
        self.old_accel = {}
        self.role = "leader" if port == LEADER else "follower"
        self.cal = load_calibration().get(self.role) if REAL else None   # the simulator is its own calibration
        self.clamped = set()      # (joint, upper end?) already reported as held back by the safety range
        self.target = None        # the final pose of the move in progress, for that report
        if self.cal and self.role == "follower":
            print("@@view cal " + json.dumps(self.cal, separators=(",", ":")), flush=True)   # the page draws true angles

    # steps <-> degrees: the simulator's convention, or this arm's calibration
    def deg(self, name, steps):
        c = self.cal and self.cal.get(name)
        return c["sign"] * (steps - c["zero"]) / STEPS_PER_DEG if c else to_deg(steps)

    def steps_of(self, name, deg):
        c = self.cal and self.cal.get(name)
        return int(round(c["zero"] + c["sign"] * deg * STEPS_PER_DEG)) if c else to_steps(deg)

    # reading
    def read_steps(self, tries=8):
        for _ in range(tries):
            if self.reader.txRxPacket() == scs.COMM_SUCCESS and all(
                    self.reader.isAvailable(i, PRESENT, 2) for i in IDS.values()):
                return {n: signed(self.reader.getData(i, PRESENT, 2)) for n, i in IDS.items()}
        raise RuntimeError("could not read the six joints: 모터 6개 중 대답이 없는 것이 있습니다. "
                           "팔로워 팔의 전원 어댑터, 모터 사이 케이블, USB 케이블을 확인하고 '로봇 진단' 레슨을 실행해 보세요.")

    def read(self):
        """The six joint angles in degrees."""
        return {n: self.deg(n, s) for n, s in self.read_steps().items()}

    # writing
    def _limit(self, name):
        if name not in self.reg_limits:
            i = IDS[name]
            lo, c1, _ = retry(lambda: self.pk.read2ByteTxRx(self.port, i, MIN_LIMIT))
            hi, c2, _ = retry(lambda: self.pk.read2ByteTxRx(self.port, i, MAX_LIMIT))
            ok = c1 == c2 == scs.COMM_SUCCESS and hi > lo
            # 0..4095 (or no answer) is "no limit set": with a Homing_Offset the joint may then read below 0 or
            # above 4095, and the range recorded in lesson 13 (or the start pose) is what holds it
            self.reg_limits[name] = (lo, hi) if ok and (lo, hi) != (0, 4095) else (-4095, 8191)
        return self.reg_limits[name]

    def _range(self, name):
        """Where this joint may be sent (steps): inside the calibrated range (a little inside its ends) or, not
        calibrated, near the start pose; on a real arm the range always includes the start pose itself, so the
        first goal (= where it is) never pulls it somewhere else, even from a rest pose outside the recorded range."""
        lo, hi = self._limit(name)
        if not REAL:
            return lo, hi
        c = self.cal and self.cal.get(name)
        if c:
            m = CAL_MARGIN_DEG * STEPS_PER_DEG
            lo, hi = max(lo, c["min"] + m), min(hi, c["max"] - m)
        elif self.home:
            span = MAX_REAL_DEG * STEPS_PER_DEG
            lo, hi = max(lo, self.home[name] - span), min(hi, self.home[name] + span)
        if self.home:
            lo, hi = min(lo, self.home[name]), max(hi, self.home[name])
        return lo, hi

    def limits(self):
        """Per joint, in degrees (this arm's convention): where it may go ("min", "max"), and how fast a goal may
        change ("max_speed", deg/s, in stream()/play()) and how hard the motor accelerates ("max_accel", deg/s^2:
        the servo's own limit on a real arm, ACCEL_LIMIT). Read this instead of computing from the calibration."""
        out = {}
        for n in JOINTS:
            lo, hi = self._range(n)
            a, b = self.deg(n, max(lo, -4095)), self.deg(n, min(hi, 8191))
            out[n] = {"min": round(min(a, b), 1), "max": round(max(a, b), 1), "max_speed": STREAM_MAX_DEG_S,
                      "max_accel": round(ACCEL_LIMIT * 100 / STEPS_PER_DEG) if REAL else None}
        return out

    def _write(self, pose_deg):
        self.writer.clearParam()
        for name, deg in pose_deg.items():
            want = self.steps_of(name, deg)
            lo, hi = self._range(name)
            c = self.cal and self.cal.get(name)
            steps = int(max(lo, min(hi, want)))
            side = (name, want > steps)                     # report each end of each joint once
            if REAL and steps != want and side not in self.clamped and abs(steps - want) > STEPS_PER_DEG:
                self.clamped.add(side)
                why = ("보정한 범위의 끝이에요" if c else
                       f"보정 전이라 시작 자세 ±{MAX_REAL_DEG:.0f}°까지만 움직여요. '13 로봇 보정'을 하면 실제 범위만큼 움직입니다")
                # name the move's final target, not the in-between angle that first crossed the limit
                goal = (self.target or {}).get(name, deg)
                print(f"  (안전 범위: {name}은 목표 {goal:+.0f}° 대신 {self.deg(name, steps):+.0f}°에서 멈췄어요. {why})",
                      file=sys.stderr, flush=True)
            v = unsigned(steps)
            self.writer.addParam(IDS[name], [scs.SCS_LOBYTE(v), scs.SCS_HIBYTE(v)])
        self.writer.txPacket()

    def settled_steps(self):
        """The joints read until two reads in a row agree (within 2 degrees), then checked: a value no joint can
        have, or (calibrated) one far outside the recorded range, stops here, before any torque."""
        last = None
        for _ in range(6):
            now = self.read_steps()
            if last and all(abs(now[n] - last[n]) <= 2 * STEPS_PER_DEG for n in JOINTS):
                break
            last = now
            time.sleep(0.03)
        else:
            raise RuntimeError("관절 값이 읽을 때마다 크게 달라요: 팔이 움직이는 중이거나 케이블이 헐거워요. "
                               "팔을 멈추고 다시 실행하세요 (힘은 켜지 않았어요).")
        bad = []
        for n in JOINTS:
            c = self.cal and self.cal.get(n)
            far = 30 * STEPS_PER_DEG
            if abs(now[n]) > 8191:
                bad.append(f"{n} 값 {now[n]} (있을 수 없는 값)")
            elif REAL and c and not c["min"] - far <= now[n] <= c["max"] + far:
                bad.append(f"{n} {self.deg(n, now[n]):+.0f}° (보정한 범위 {self.deg(n, c['min']):+.0f}°…{self.deg(n, c['max']):+.0f}°에서 30° 넘게 벗어남)")
        if bad:
            raise RuntimeError("관절 값이 이상해서 힘(토크)을 켜지 않았어요: " + ", ".join(bad) +
                               ". 보정이 이 팔과 맞지 않을 수 있어요: '13 로봇 보정'을 다시 해 주세요.")
        return now

    def torque_on(self):
        self.home = self.settled_steps() if REAL else self.read_steps()
        self.goal = {n: self.deg(n, s) for n, s in self.home.items()}
        for i in IDS.values():
            v, c, _ = retry(lambda: self.pk.read1ByteTxRx(self.port, i, ACCEL))
            if c == scs.COMM_SUCCESS:
                self.old_accel[i] = v
            retry(lambda: self.pk.write1ByteTxRx(self.port, i, ACCEL, ACCEL_LIMIT))
        self._write(self.goal)                       # goal = present pose before torque: no jump
        for i in IDS.values():
            if retry(lambda: self.pk.write1ByteTxRx(self.port, i, TORQUE, 1))[-2] != scs.COMM_SUCCESS:
                print(f"경고: 모터 {i}의 힘(토크)을 켜지 못했습니다", file=sys.stderr)

    def torque_off(self):
        for i in IDS.values():
            retry(lambda: self.pk.write1ByteTxRx(self.port, i, TORQUE, 0))
            if i in self.old_accel:
                retry(lambda: self.pk.write1ByteTxRx(self.port, i, ACCEL, self.old_accel[i]))

    def move_to(self, pose, seconds=1.0, profile=smooth, hz=25):
        """Move the joints named in `pose` (degrees) there in `seconds`; the others hold still."""
        if self.goal is None:
            raise RuntimeError("torque is off: use `with Arm() as arm:`")
        if REAL:
            seconds *= 2
        start = dict(self.goal)
        target = self.target = {**start, **pose}
        n = max(1, int(seconds * hz))
        t0 = time.perf_counter()
        try:
            for k in range(1, n + 1):
                s = profile(k / n)
                self.goal = {j: start[j] + (target[j] - start[j]) * s for j in JOINTS}
                self._write(self.goal)
                wait = t0 + k / hz - time.perf_counter()
                if wait > 0:
                    time.sleep(wait)
        finally:
            self.target = None                       # a direct _write (teleop) reports its own angle

    def go(self, x, y, z, pitch=90.0, seconds=1.0, roll=None, gripper=None):
        """Move the gripper tip to (x, y, z) cm with inverse kinematics."""
        pose = ik(x, y, z, pitch)
        if roll is not None:
            pose["wrist_roll"] = roll
        if gripper is not None:
            pose["gripper"] = gripper
        self.move_to(pose, seconds)

    def gripper(self, opening_deg, seconds=0.5):
        """0 = closed, about 40 = wide open."""
        self.move_to({"gripper": opening_deg}, seconds)

    # streaming: your own timing (dances, music, teleoperation), with the same safety as move_to
    def stream(self, pose, hz=30):
        """Send one goal now (degrees; joints not named hold still) and return. Call it hz times a second. Each joint's
        goal changes by at most STREAM_MAX_DEG_S / hz per call (a jump becomes a quick, limited move), and stays in
        limits(). Returns the goal actually sent."""
        if self.goal is None:
            raise RuntimeError("torque is off: use `with Arm() as arm:`")
        step = STREAM_MAX_DEG_S / hz
        goal = {}
        for j in JOINTS:
            want = pose.get(j, self.goal[j])
            goal[j] = self.goal[j] + max(-step, min(step, want - self.goal[j]))
        self.goal = goal
        self._write(goal)
        return dict(goal)

    def play(self, poses, hz=30):
        """Play a list of poses (dicts in degrees), hz of them a second, through stream(). Keeps the beat: a late
        tick does not shift the ones after it. Returns how many ticks ran late."""
        t0, late = time.perf_counter(), 0
        for k, pose in enumerate(poses):
            self.stream(pose, hz)
            wait = t0 + (k + 1) / hz - time.perf_counter()
            if wait > 0:
                time.sleep(wait)
            else:
                late += 1
        return late

    # `with Arm() as arm:` turns torque on, and at the end goes back to the start pose and turns it off
    def __enter__(self):
        self.torque_on()
        return self

    def __exit__(self, *exc):
        # parking must finish even if ■ is pressed again: a second SIGINT here would leave the arm half way
        # with its torque about to go off
        try:
            signal.signal(signal.SIGINT, signal.SIG_IGN)
        except ValueError:                       # not the main thread: nothing to do
            pass
        try:
            if self.home:
                self.move_to({n: self.deg(n, s) for n, s in self.home.items()}, 1.5)
                time.sleep(0.3)
        finally:
            self.torque_off()
            self.port.closePort()
        return False


class Leader(Arm):
    """The leader arm (the one a person moves by hand): read only. Its torque is never turned on.

        with Leader() as leader:
            print(leader.read())
    """
    def __init__(self, port=LEADER):
        super().__init__(port)

    def torque_on(self):
        self.home = self.read_steps()                # remember where it started; no torque, nothing written

    def move_to(self, pose, seconds=1.0, profile=None, hz=25):
        raise RuntimeError("리더 팔은 사람이 손으로 움직이는 팔이라 명령을 보내지 않습니다")

    def __exit__(self, *exc):
        self.port.closePort()
        return False


def view(command):
    """Tell the WebRobot page's 3D view something: "clear" (the trail), "reset" (the cube),
    "trail rainbow", "trail fade" or "trail off". Elsewhere it is only a printed line."""
    print(f"@@view {command}", flush=True)


def bar(deg, width=21, span=90):
    """A text gauge for -span..+span degrees: the needle is |."""
    k = int(round((max(-span, min(span, deg)) + span) / (2 * span) * (width - 1)))
    return "".join("|" if i == k else ("+" if i == width // 2 else "-") for i in range(width))
