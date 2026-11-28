# Lesson 3: move one joint, and see why "how" matters as much as "where".
# A linear profile starts and stops with a jerk; a smooth (minimum-jerk) profile eases in and out.
from so101 import Arm, smooth


def linear(s):
    return s


ANGLE = 45      # try 20 or 70

print("시간에 따른 진행률 (0 → 1)")
print("  t     linear  smooth")
for k in range(0, 11, 2):
    s = k / 10
    print(f"  {s:.1f}   {linear(s):.2f}    {smooth(s):.2f}   " + "#" * int(smooth(s) * 20))

with Arm() as arm:
    print(f"\n1) shoulder_pan → +{ANGLE}°, 직선(linear) 프로필: 출발과 정지가 툭 끊깁니다")
    arm.move_to({"shoulder_pan": ANGLE}, seconds=1.5, profile=linear)
    print(f"2) shoulder_pan → -{ANGLE}°, 부드러운(smooth) 프로필: 천천히 출발해 천천히 멈춥니다")
    arm.move_to({"shoulder_pan": -ANGLE}, seconds=2.0, profile=smooth)
    print("3) 팔꿈치(elbow_flex)를 접었다 펴기")
    arm.move_to({"elbow_flex": -50}, seconds=1.2)
    arm.move_to({"elbow_flex": 0}, seconds=1.2)
    print("4) 처음 자세로 돌아갑니다")
print("끝. ANGLE 값을 바꿔 다시 실행해 보세요.")
