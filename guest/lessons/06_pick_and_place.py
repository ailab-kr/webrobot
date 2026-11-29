# Lesson 6: pick and place. Break a task into small motions: above, down, grip, up, carry, down, release.
# The simulator's 3D view has a cube at CUBE and a target pad at PLACE (both on the table, in cm).
import math
import time

from so101 import Arm

CUBE = (14.1, 14.1)       # x, y of the cube (left front)
PLACE = (14.1, -14.1)     # x, y of the target pad (right front)
GRIP_Z = 1.0              # tip height when gripping (the cube is 2.4 cm tall)
SAFE_Z = 6.0              # travel height (pointing down, the long gripper puts the wrist 16 cm higher)
DOWN = 180                # pitch: gripper pointing straight down
OPEN, CLOSED = 40, 0
# An open gripper's gap is not at its tip: the moving jaw swings out, so the middle of the gap is about 2 cm further
# from the robot than the closed tip. Aim the tip that much closer to the robot and the cube lands between the jaws
# (measured in Genesis; a real SO-101 is built the same way).
GAP = 2.0
r = math.hypot(*CUBE)
PICK = (CUBE[0] * (r - GAP) / r, CUBE[1] * (r - GAP) / r)

with Arm() as arm:
    steps = [
        ("물체 위로",     lambda: arm.go(*PICK, SAFE_Z, DOWN, seconds=1.8, gripper=OPEN)),
        ("내려가기",      lambda: arm.go(*PICK, GRIP_Z, DOWN, seconds=1.2)),
        ("잡기",          lambda: (arm.gripper(CLOSED, 0.6), time.sleep(0.5))),   # a real gripper closes after the command: wait
        ("들어 올리기",   lambda: arm.go(*PICK, SAFE_Z, DOWN, seconds=1.0)),
        ("옮기기",        lambda: arm.go(*PLACE, SAFE_Z, DOWN, seconds=2.0)),
        ("내려놓기",      lambda: arm.go(*PLACE, GRIP_Z + 0.5, DOWN, seconds=1.2)),
        ("놓기",          lambda: arm.gripper(OPEN, 0.6)),
        ("빠져나오기",    lambda: arm.go(*PLACE, SAFE_Z, DOWN, seconds=1.0)),
    ]
    for k, (what, do) in enumerate(steps, 1):
        print(f"[{k}/{len(steps)}] {what}")
        do()
print("완료! 물체가 목표 위치로 옮겨졌는지 3D 화면에서 확인하세요. (물체 리셋: 3D 화면의 ⟲ 버튼)")
