"""Ping IDs 1..6 with the Feetech SDK and print each result code, twice."""
import time
import scservo_sdk as scs

port = scs.PortHandler("/dev/ttyACM0"); port.openPort(); port.setBaudRate(1_000_000)
pk = scs.PacketHandler(0)
for rnd in range(2):
    for i in range(1, 7):
        t0 = time.perf_counter()
        model, comm, err = pk.ping(port, i)
        print(rnd, i, model, pk.getTxRxResult(comm), err, f"{(time.perf_counter()-t0)*1000:.1f} ms")
