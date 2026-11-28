"""Measure Feetech round trips through the serial device (raw pyserial, no SDK timeouts).

Prints the distribution for a single-servo ping and for a 6-servo sync read (one request, six replies).
"""
import sys
import time

import serial

dev = sys.argv[1] if len(sys.argv) > 1 else "/dev/ttyACM0"
n = int(sys.argv[2]) if len(sys.argv) > 2 else 500
s = serial.Serial(dev, 1_000_000, timeout=1)


def pkt(i, ins, params=()):
    body = [i, len(params) + 2, ins, *params]
    return bytes([0xFF, 0xFF, *body, ~sum(body) & 0xFF])


def dist(name, req, reply_len):
    rtts = []
    for _ in range(n):
        s.reset_input_buffer()
        t0 = time.perf_counter()
        s.write(req)
        got = s.read(reply_len)
        rtts.append((time.perf_counter() - t0) * 1000)
        assert len(got) == reply_len, got.hex()
    rtts.sort()
    q = lambda p: rtts[min(len(rtts) - 1, int(p * len(rtts)))]
    over = sum(r > 16 for r in rtts)
    print(f"{name}: n={n} p50 {q(.5):.1f} p90 {q(.9):.1f} p99 {q(.99):.1f} max {rtts[-1]:.1f} ms; over 16 ms: {over}")


dist("ping", pkt(1, 0x01), 6)
dist("sync-read 6x2B", pkt(0xFE, 0x82, [56, 2, 1, 2, 3, 4, 5, 6]), 6 * 8)
