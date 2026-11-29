# Lesson 14: record demonstrations for the robot to learn from (imitation learning, step 1 of 3).
# You show a motion several times; each try is saved as an "episode": the arm's angles 10 times a second, and what
# it was told to do next. Then '🧠 GPU 학습' (top of the page) sends them to the classroom GPU, and lesson 15 runs
# what it learned. LeRobot collects data the same way (lerobot-record), then trains a policy on a GPU.
#
#   two arms (리더 + 팔로워): you move the leader, the follower copies it, both are recorded
#   one arm or the simulator: the follower's power is off and you move it by hand (simulator: the sliders)
import json
import os
import sys
import time

from so101 import JOINTS, LEADER, REAL, Arm, Leader, bar

TASK = os.environ.get("TASK", "demo")          # the name of what you are teaching (a folder of episodes)
EPISODES = int(os.environ.get("DEMO_EPISODES", 5))
SECONDS = float(os.environ.get("DEMO_SECONDS", 6))
HZ = 10
FAST = os.environ.get("DEMO_FAST") == "1"      # the tests move a simulated arm quickly
FOLDER = os.path.expanduser(f"~/ws/data/{TASK}")


def wait_still(read, seconds, what):
    print(what, flush=True)
    t_end, last, since = time.time() + (20 if FAST else 30), read(), time.time()
    while time.time() < t_end:
        time.sleep(0.1)
        now = read()
        if max(abs(now[n] - last[n]) for n in JOINTS) > 1.5:
            last, since = now, time.time()
        elif time.time() - since >= seconds:
            return
    print("  (기다리지 않고 시작합니다)")


os.makedirs(FOLDER, exist_ok=True)
first = len([f for f in os.listdir(FOLDER) if f.startswith("ep_")])
two_arms = os.path.exists(LEADER)
follower = Arm()
leader = Leader() if two_arms else None
if two_arms:
    follower.torque_on()
    leader.torque_on()                        # a leader only reads: this just notes where it starts
    l0 = {n: leader.deg(n, s) for n, s in leader.home.items()}
    f0 = dict(follower.goal)
    absolute = bool(leader.cal and follower.cal)
    print("두 팔 모드: 리더 팔을 손으로 움직이면 팔로워가 따라 하고, 둘 다 기록됩니다.")
else:
    follower.torque_off()
    print("한 팔 모드: 팔로워의 힘을 껐어요. " + ("손으로" if REAL else "왼쪽 슬라이더로") + " 팔을 움직여 시범을 보이세요.")
print(f"과제 '{TASK}': 시범 {EPISODES}번, 한 번에 {SECONDS:.0f}초. 매번 같은 자세에서 시작해 같은 동작을 보여 주세요.\n")

try:
    for e in range(EPISODES):
        wait_still(follower.read, 0.8 if FAST else 1.5, f"[{e + 1}/{EPISODES}] 시작 자세에서 잠깐 멈추세요...")
        for c in ("3", "2", "1"):
            print(f"  {c}", flush=True)
            time.sleep(0.2 if FAST else 0.8)
        print(f"  ⏺ 녹화 시작! ({SECONDS:.0f}초)", flush=True)
        states, actions = [], []
        t0 = time.perf_counter()
        for k in range(int(SECONDS * HZ)):
            s = follower.read()
            if two_arms:
                now = leader.read()
                goal = {n: (now[n] if absolute else f0[n] + now[n] - l0[n]) for n in JOINTS}
                follower.goal = goal
                follower._write(goal)
                actions.append([goal[n] for n in JOINTS])
            states.append([s[n] for n in JOINTS])
            time.sleep(max(0.0, t0 + (k + 1) / HZ - time.perf_counter()))
        if not two_arms:                       # by hand: what it did next is what it was "told"
            actions = states[1:] + states[-1:]
        path = os.path.join(FOLDER, f"ep_{first + e:03d}.json")
        with open(path, "w") as f:
            json.dump({"task": TASK, "hz": HZ, "joints": JOINTS, "source": "teleop" if two_arms else "hand",
                       "states": states, "actions": actions}, f)
        span = max(max(r[j] for r in states) - min(r[j] for r in states) for j in range(6))
        print(f"  ⏹ 저장: {os.path.basename(path)} ({len(states)}칸, 가장 크게 움직인 관절 {span:.0f}°)"
              + ("   ! 거의 안 움직였어요: 다시 녹화해 보세요" if span < 5 else ""), flush=True)
except KeyboardInterrupt:
    print("■ 멈췄어요. 그때까지의 시범은 저장돼 있어요.")
finally:
    if two_arms:
        follower.__exit__(None, None, None)
        leader.__exit__(None, None, None)
    else:
        follower.port.closePort()

total = len([f for f in os.listdir(FOLDER) if f.startswith("ep_")])
print(f"\n과제 '{TASK}'의 시범은 모두 {total}개예요 (~/ws/data/{TASK}).")
print("다음: 위쪽 '🧠 GPU 학습'을 누르고 과제 이름을 넣어 학습시키세요. 그다음 레슨 15로 실행!")
