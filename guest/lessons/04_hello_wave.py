# Lesson 4: say hello. A motion is a list of keyframes (pose + time); the robot moves smoothly between them.
# This is how animators and robot programmers build motions. Edit the list and run it again.
from so101 import Arm

HELLO = [
    # (what,               pose in degrees,                                                      seconds)
    ("손 들기",            {"shoulder_pan": 0, "shoulder_lift": -15, "elbow_flex": -75, "wrist_flex": -10}, 1.4),
    ("손바닥 펴기",        {"gripper": 35, "wrist_roll": 0}, 0.5),
    ("흔들기 →",           {"wrist_flex": 25, "shoulder_pan": 10}, 0.35),
    ("흔들기 ←",           {"wrist_flex": -30, "shoulder_pan": -10}, 0.35),
    ("흔들기 →",           {"wrist_flex": 25, "shoulder_pan": 10}, 0.35),
    ("흔들기 ←",           {"wrist_flex": -30, "shoulder_pan": -10}, 0.35),
    ("흔들기 →",           {"wrist_flex": 25, "shoulder_pan": 0}, 0.35),
    ("손 모으기",          {"wrist_flex": 0, "gripper": 0}, 0.5),
    ("인사(꾸벅)",         {"shoulder_lift": 35, "elbow_flex": 10, "wrist_flex": 45}, 1.2),
    ("고개 들기",          {"shoulder_lift": 0, "elbow_flex": 0, "wrist_flex": 0}, 1.2),
    ("빙글",               {"wrist_roll": 180}, 1.0),
    ("제자리",             {"wrist_roll": 0}, 1.0),
]

with Arm() as arm:
    for k, (what, pose, seconds) in enumerate(HELLO, 1):
        print(f"[{k:2d}/{len(HELLO)}] {what:10s} {seconds:.2f}s  {pose}")
        arm.move_to(pose, seconds)
print("안녕하세요! HELLO 목록에 동작을 더해 나만의 인사를 만들어 보세요.")
