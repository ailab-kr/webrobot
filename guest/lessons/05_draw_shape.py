# Lesson 5: draw in the air with inverse kinematics (IK).
# We say where the gripper tip should be (x, y, z in cm); ik() works out the joint angles with trigonometry.
# The 3D view draws the tip's path. Change SHAPE to "circle", "heart" or "star".
import math

from so101 import Arm, fk, ik

SHAPE = "heart"
WALL_X = 28.0           # an imaginary wall 28 cm in front of the robot
CENTER_Z = 17.0         # the drawing's centre height
SIZE = 5.0              # cm
POINTS = 90


def shape_point(t):     # t: 0..1 -> (sideways, up) on the wall, roughly -1..1
    a = 2 * math.pi * t
    if SHAPE == "circle":
        return math.cos(a), math.sin(a)
    if SHAPE == "heart":
        return 16 * math.sin(a) ** 3 / 16, (13 * math.cos(a) - 5 * math.cos(2 * a) - 2 * math.cos(3 * a) - math.cos(4 * a)) / 16
    if SHAPE == "star":
        k = int(t * 5)
        f = t * 5 - k
        p = [(math.sin(2 * math.pi * (2 * j) / 5), math.cos(2 * math.pi * (2 * j) / 5)) for j in (k, k + 1)]
        return p[0][0] + (p[1][0] - p[0][0]) * f, p[0][1] + (p[1][1] - p[0][1]) * f
    raise ValueError(SHAPE)


def target(t):
    u, v = shape_point(t)
    return WALL_X, u * SIZE, CENTER_Z + v * SIZE


x, y, z = target(0)
q = ik(x, y, z)
print(f"IK 예시: 끝점 ({x:.1f}, {y:.1f}, {z:.1f}) cm  →  " + ", ".join(f"{k} {v:+.1f}°" for k, v in q.items()))
print("검산 FK: 각도 → 끝점 (" + ", ".join(f"{c:.1f}" for c in fk({**q, "wrist_roll": 0, "gripper": 0})) + ") cm\n")

with Arm() as arm:
    print(f"시작점으로 이동, {SHAPE} 그리기 ({POINTS}개 점)")
    arm.go(*target(0), seconds=1.5)
    for k in range(1, POINTS + 1):
        arm.go(*target(k / POINTS), seconds=0.06)
        if k % 15 == 0:
            print(f"  {k * 100 // POINTS:3d}%  끝점 = ({x:.1f}, {target(k / POINTS)[1]:+.1f}, {target(k / POINTS)[2]:.1f}) cm")
    print("완성! 왼쪽 3D 화면에서 궤적을 돌려 보세요.")
