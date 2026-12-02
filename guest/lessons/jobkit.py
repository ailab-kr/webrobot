"""jobkit.py: run WebRobot JOB programs (the vocational course's teach-pendant programs) on the arm.

The robot station turns a team's JOB into Python that uses this (see web/job.mjs, toPython):

    from jobkit import JobArm, step
    P = {"P1": {"shoulder_pan": 20.0, ...}, "P2": {...}}
    with JobArm() as arm:
        step(0, "MOVJ P1 · 1.5초")
        arm.movj(P["P1"], 1.5)     # joint interpolation
        arm.movl(P["P2"], 1.0)     # a straight line for the tip (inverse kinematics)
        arm.grip(closed=True)      # 0 = closed, 40 = open
        arm.wait(0.5)

JOB_SPEED (percent, 10..100) slows every motion down: the station's speed override, 25 % for a first real run.
The pose is printed as "@@pose a,b,c,d,e,f" a few times a second, so the station's 3D view follows the arm.

    python3 jobkit.py teach      the leader arm drives the follower; the station saves poses as points
"""
import math
import os
import sys
import time

from so101 import JOINTS, LEADER, REAL, Arm, Leader, fk, ik, smooth

SPEED = max(10.0, min(100.0, float(os.environ.get("JOB_SPEED", "100")))) / 100
OPEN, CLOSED, GRIP_WAIT = 40.0, 0.0, 0.4


def emit(pose):
    print("@@pose " + ",".join(f"{pose[j]:.1f}" for j in JOINTS), flush=True)


def step(k, text, cycle=0):
    """Tell the station which line runs now (it highlights it), and print it."""
    print(f"@@job step {k} {cycle}", flush=True)
    print(f"[{cycle + 1}회차 {k + 1}] {text}", flush=True)


def pitch_of(q):
    """The gripper's angle from straight up (90 forward, 180 down), as ik() takes it."""
    return q["shoulder_lift"] + 90 + q["elbow_flex"] + q["wrist_flex"]


class JobArm(Arm):
    _writes = 0

    def _write(self, pose_deg):
        super()._write(pose_deg)
        self._writes += 1
        if self._writes % 3 == 0 and len(pose_deg) == len(JOINTS):
            emit(pose_deg)

    def torque_on(self):
        super().torque_on()
        emit(self.goal)

    # a point is a position: the gripper stays as it is (only grip() opens or closes it)
    def movj(self, point, seconds=1.5):
        """All joints to the point together (joint interpolation)."""
        self.move_to({j: v for j, v in point.items() if j != "gripper"}, seconds / SPEED)

    def movl(self, point, seconds=1.5, hz=25):
        """The tip to the point in a straight line, the gripper's pitch turning evenly on the way."""
        start = dict(self.goal)
        target = {**start, **{j: v for j, v in point.items() if j != "gripper"}}
        a, b = fk(start), fk(target)
        pa, pb = pitch_of(start), pitch_of(target)
        seconds = seconds / SPEED * (2 if REAL else 1)
        n = max(1, int(seconds * hz))
        t0 = time.perf_counter()
        for k in range(1, n + 1):
            s = smooth(k / n)
            x, y, z = (a[i] + (b[i] - a[i]) * s for i in range(3))
            try:
                pose = ik(x, y, z, pa + (pb - pa) * s)
            except ValueError:
                print(f"  (직선 경로가 팔이 닿지 않는 곳을 지나요: {x:.1f}, {y:.1f}, {z:.1f} cm. 관절 이동으로 갑니다)", file=sys.stderr, flush=True)
                self.move_to(target, max(0.5, seconds * (1 - s)) / (2 if REAL else 1))
                return
            # atan2's pan: keep it on the start's turn
            pan = pose["shoulder_pan"]
            while pan - start["shoulder_pan"] > 180:
                pan -= 360
            while pan - start["shoulder_pan"] < -180:
                pan += 360
            pose["shoulder_pan"] = pan
            for j in ("wrist_roll", "gripper"):
                pose[j] = start[j] + (target[j] - start[j]) * s
            self.goal = pose
            self._write(pose)
            wait = t0 + k / hz - time.perf_counter()
            if wait > 0:
                time.sleep(wait)

    def grip(self, closed=True, seconds=0.6):
        self.move_to({"gripper": CLOSED if closed else OPEN}, seconds / SPEED)
        if closed:
            time.sleep(GRIP_WAIT)

    def wait(self, seconds):
        time.sleep(seconds)


def teach(seconds=600, hz=30):
    """The leader arm drives the follower (as lesson 12); the follower's pose is printed for the station."""
    if not os.path.exists(LEADER):
        print("리더 팔이 연결되지 않았어요. 스테이션 위쪽에서 두 팔을 연결하세요.")
        sys.exit(2)
    with Leader() as leader, JobArm() as follower:
        l0 = {n: leader.deg(n, s) for n, s in leader.home.items()}
        f0 = dict(follower.goal)
        if leader.cal and follower.cal:
            print("두 팔 모두 보정돼 있어요: 팔로워가 리더와 같은 각도로 움직여요.")
            follower.move_to({n: l0[n] for n in JOINTS}, seconds=2.0)
            f0 = dict(l0)
        elif REAL and not follower.cal:
            print("팔로워가 보정되지 않았어요: 저장한 포인트가 3D와 맞지 않아요. 먼저 '13 로봇 보정'을 하세요.")
        print("티칭 시작: 리더 팔을 움직여 자세를 잡고, 스테이션에서 '📍 포인트 저장'을 누르세요. 끝: ■ 정지")
        t0 = time.perf_counter()
        k = 0
        try:
            while time.perf_counter() - t0 < seconds:
                try:
                    now = leader.read()
                except RuntimeError:
                    continue
                goal = {n: f0[n] + (now[n] - l0[n]) for n in JOINTS}
                follower.goal = goal
                follower._write(goal)
                k += 1
                time.sleep(max(0.0, t0 + k / hz - time.perf_counter()))
        except KeyboardInterrupt:
            print("티칭 끝. 팔로워는 처음 자세로 돌아갑니다.")


if __name__ == "__main__":
    if sys.argv[1:2] == ["teach"]:
        teach(float(os.environ.get("TEACH_SECONDS", 600)))
    else:
        print(__doc__)
