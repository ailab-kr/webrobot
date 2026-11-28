# Lesson 1: talk to a servo byte by byte.
# No library, only pyserial: build a Feetech packet by hand, send it on /dev/ttyACM0, and read the reply.
# Nothing moves: PING and READ only.
import serial

ser = serial.Serial("/dev/ttyACM0", 1_000_000, timeout=0.2)

PING, READ = 0x01, 0x02


def packet(servo_id, instruction, params=()):
    body = [servo_id, len(params) + 2, instruction, *params]
    checksum = ~sum(body) & 0xFF                 # invert the low byte of the sum
    return bytes([0xFF, 0xFF, *body, checksum])  # FF FF = "a packet starts here"


def hexs(data):
    return " ".join(f"{b:02X}" for b in data)


def ask(pkt, reply_len):
    ser.reset_input_buffer()
    ser.write(pkt)
    return ser.read(reply_len)


print("== 1) PING: 1번 모터야, 있니? ==")
p = packet(1, PING)
r = ask(p, 6)
print(f"보냄  {hexs(p)}")
print("      FF FF | ID 01 | 길이 02 | 명령 01(PING) | 체크섬")
print(f"받음  {hexs(r)}")
print("      FF FF | ID 01 | 길이 02 | 오류 00(없음) | 체크섬")

print("\n== 2) 버스에 모터가 몇 개 있을까? ==")
found = [i for i in range(1, 11) if len(ask(packet(i, PING), 6)) == 6]
print(f"대답한 모터 ID: {found}  ({len(found)}개)")

print("\n== 3) READ: 모델 번호(주소 3, 2바이트) 읽기 ==")
p = packet(1, READ, [3, 2])
r = ask(p, 8)
model = r[5] | (r[6] << 8)                       # little-endian: low byte first
print(f"보냄  {hexs(p)}")
print(f"받음  {hexs(r)}")
print(f"모델 = {r[6]:02X}{r[5]:02X}(16진) = {model}  -> 777 이면 STS3215 모터")

print("\n== 4) READ: 각 관절의 현재 위치(주소 56, 2바이트) ==")
names = ["shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll", "gripper"]
for i, name in enumerate(names, 1):
    r = ask(packet(i, READ, [56, 2]), 8)
    steps = r[5] | (r[6] << 8)
    print(f"  {i} {name:14s} {steps:5d} 스텝 = {(steps - 2048) * 360 / 4096:+7.1f}°")

print("\n정리: 로봇 제어는 결국 '정해진 형식의 바이트'를 주고받는 일입니다.")
print("다음 레슨부터는 이 일을 대신 해 주는 라이브러리(Feetech SDK)를 씁니다.")
