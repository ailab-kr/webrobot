"""so101.py: a small, readable helper for the WebRobot lessons.

It talks to the SO-101's six Feetech STS3215 servos with the Feetech SDK (the layer LeRobot also uses), in
degrees instead of raw servo steps:

    from so101 import Arm
    with Arm() as arm:                       # torque on, safely (goal = present pose first)
        arm.move_to({"shoulder_pan": 30}, seconds=1.5)
    # leaving the block: back to the starting pose, torque off

Angles: 0 degrees is servo step 2048 (the middle). 4096 steps = 360 degrees.

Geometry (centimetres) used by ik() and fk(), the same numbers the page's 3D view is drawn with. They are the SO-101
follower's, measured on its URDF (TheRobotStudio/SO-ARM100, so101_new_calib.urdf) posed in Genesis World:
    H  = 11.66  shoulder axis above the table     S  = 3.04  shoulder axis in front of the pan axis
    L1 = 11.6   shoulder -> elbow                 L2 = 13.5  elbow -> wrist
    L3 = 15.94  wrist axis -> gripper tip (the URDF's gripper frame, between the jaw tips)
At all zeros the upper arm points up, the forearm and gripper point forward: an "L".
Coordinates: x forward, y to the robot's left, z up; the pan axis is at x = y = 0.

On a real arm (the page sets WEBROBOT_REAL=1) every joint stays within MAX_REAL_DEG of the pose it started in
and moves at half speed: the real arm's calibration is not the simulator's, so absolute poses are not trusted.
"""
import math
import os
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
ACCEL_LIMIT = 50            # unit 100 steps/s^2; gentle on a real arm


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
        self.limits = {}
        self.old_accel = {}

    # reading
    def read_steps(self, tries=8):
        for _ in range(tries):
            if self.reader.txRxPacket() == scs.COMM_SUCCESS and all(
                    self.reader.isAvailable(i, PRESENT, 2) for i in IDS.values()):
                return {n: self.reader.getData(i, PRESENT, 2) for n, i in IDS.items()}
        raise RuntimeError("could not read the six joints: 모터 6개 중 대답이 없는 것이 있습니다. "
                           "팔로워 팔의 전원 어댑터, 모터 사이 케이블, USB 케이블을 확인하고 '로봇 진단' 레슨을 실행해 보세요.")

    def read(self):
        """The six joint angles in degrees."""
        return {n: to_deg(s) for n, s in self.read_steps().items()}

    # writing
    def _limit(self, name):
        if name not in self.limits:
            i = IDS[name]
            lo, c1, _ = retry(lambda: self.pk.read2ByteTxRx(self.port, i, MIN_LIMIT))
            hi, c2, _ = retry(lambda: self.pk.read2ByteTxRx(self.port, i, MAX_LIMIT))
            self.limits[name] = (lo, hi) if c1 == c2 == scs.COMM_SUCCESS and hi > lo else (0, 4095)
        return self.limits[name]

    def _write(self, pose_deg):
        self.writer.clearParam()
        for name, deg in pose_deg.items():
            steps = to_steps(deg)
            lo, hi = self._limit(name)
            if REAL and self.home:
                span = MAX_REAL_DEG * STEPS_PER_DEG
                lo, hi = max(lo, self.home[name] - span), min(hi, self.home[name] + span)
            steps = int(max(lo, min(hi, steps)))
            self.writer.addParam(IDS[name], [scs.SCS_LOBYTE(steps), scs.SCS_HIBYTE(steps)])
        self.writer.txPacket()

    def torque_on(self):
        self.home = self.read_steps()
        self.goal = {n: to_deg(s) for n, s in self.home.items()}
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
        target = {**start, **pose}
        n = max(1, int(seconds * hz))
        t0 = time.perf_counter()
        for k in range(1, n + 1):
            s = profile(k / n)
            self.goal = {j: start[j] + (target[j] - start[j]) * s for j in JOINTS}
            self._write(self.goal)
            wait = t0 + k / hz - time.perf_counter()
            if wait > 0:
                time.sleep(wait)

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

    # `with Arm() as arm:` turns torque on, and at the end goes back to the start pose and turns it off
    def __enter__(self):
        self.torque_on()
        return self

    def __exit__(self, *exc):
        try:
            if self.home:
                self.move_to({n: to_deg(s) for n, s in self.home.items()}, 1.5)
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
