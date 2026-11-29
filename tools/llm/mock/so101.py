# A stand-in for guest/lessons/so101.py for grading generated programs: the real ik()/fk() and joint limits,
# no servos, no waiting. It keeps a tiny world (the tip, the gripper, one cube) and writes a log to $BENCH_OUT.
import atexit, importlib.util, json, os, sys, types

sys.modules.setdefault("scservo_sdk", types.ModuleType("scservo_sdk"))
_spec = importlib.util.spec_from_file_location("_real_so101", os.environ["SO101_REAL"])
_real = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_real)
ik, fk, JOINTS, smooth, view, bar = _real.ik, _real.fk, _real.JOINTS, _real.smooth, _real.view, _real.bar
H, S, L1, L2, L3 = _real.H, _real.S, _real.L1, _real.L2, _real.L3

LIM = {"shoulder_pan": (-110, 110), "shoulder_lift": (-86, 114), "elbow_flex": (-113, 80.6),
       "wrist_flex": (-90, 100), "wrist_roll": (-160, 160), "gripper": (-10, 100)}
CUBE0 = json.loads(os.environ.get("BENCH_CUBE", "[14.1, 14.1]"))
W = {"cube": [CUBE0[0], CUBE0[1], 1.2], "held": False, "events": [], "notes": [], "cube_max_z": 1.2}


def _tip(q):
    return list(fk(q))


def _pitch(q):
    return q["shoulder_lift"] + 90 + q["elbow_flex"] + q["wrist_flex"]


def _dist_xy(a, b):
    return ((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2) ** 0.5


class Arm:
    def __init__(self, port="/dev/ttyACM0"):
        self.q = {"shoulder_pan": 0, "shoulder_lift": -80, "elbow_flex": 80, "wrist_flex": 60, "wrist_roll": 0, "gripper": 0}
        self.on = False
        self.home = None
        self.goal = None

    def read(self):
        return dict(self.q)

    def torque_on(self):
        self.on = True
        self.home = dict(self.q)
        self.goal = dict(self.q)

    def torque_off(self):
        self.on = False
        self.goal = None

    def _apply(self, pose, label):
        if not self.on:
            raise RuntimeError("torque is off: use `with Arm() as arm:`")
        for j in pose:
            if j not in self.q:
                raise KeyError(j)
        before_tip, before_grip = _tip(self.q), self.q["gripper"]
        for j, v in pose.items():
            lo, hi = LIM[j]
            if not lo <= v <= hi:
                W["notes"].append(f"{j} {v:.0f} clamped to [{lo}, {hi}]")
            self.q[j] = max(lo, min(hi, float(v)))
        self.goal = dict(self.q)
        tip, grip = _tip(self.q), self.q["gripper"]
        self._world(before_tip, tip, before_grip, grip)
        W["events"].append({"op": label, "tip": [round(v, 2) for v in tip], "pitch": round(_pitch(self.q), 1),
                            "grip": round(grip, 1), "pan": round(self.q["shoulder_pan"], 1), "held": W["held"]})

    def _world(self, t0, t1, g0, g1):
        c = W["cube"]
        if W["held"]:
            if g1 >= 20:                                    # opened: the cube drops where it is
                W["held"] = False
                c[:] = [t1[0], t1[1], 1.2]
            else:
                c[:] = [t1[0], t1[1], max(1.2, t1[2] + 0.2)]
                W["cube_max_z"] = max(W["cube_max_z"], c[2])
            return
        near = _dist_xy(t1, c) <= 2.0 and t1[2] <= 2.6
        if near and t0[2] > 2.6 and g0 < 20 and g1 < 20:     # came down onto the cube with closed jaws
            W["notes"].append("jaws came down closed on the cube: pushed it away")
            c[0] += 4
        elif near and g0 >= 20 and g1 < 20:                 # closed around it
            if _pitch(self.q) < 150:
                W["notes"].append("gripped from the side (pitch < 150): the cube slipped")
            else:
                W["held"] = True

    def move_to(self, pose, seconds=1.0, profile=None, hz=25):
        self._apply(dict(pose), "move_to")

    def go(self, x, y, z, pitch=90.0, seconds=1.0, roll=None, gripper=None):
        pose = ik(x, y, z, pitch)
        if roll is not None:
            pose["wrist_roll"] = roll
        if gripper is not None:
            pose["gripper"] = gripper
        self._apply(pose, "go")

    def gripper(self, opening_deg, seconds=0.5):
        self._apply({"gripper": opening_deg}, "gripper")

    def __enter__(self):
        self.torque_on()
        return self

    def __exit__(self, *exc):
        if self.home:
            self._apply(dict(self.home), "home")
        self.torque_off()
        return False


@atexit.register
def _dump():
    out = os.environ.get("BENCH_OUT")
    if out:
        with open(out, "w") as f:
            json.dump(W, f)
