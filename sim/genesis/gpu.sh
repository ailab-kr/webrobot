#!/bin/sh
# Start or stop both Genesis servers on an NVIDIA GPU (Linux or WSL2), in the background.
#   sh sim/genesis/gpu.sh start [GPU]    physics lab ws://127.0.0.1:8765 (cuda) + arena ws://127.0.0.1:8770 (gpu); GPU = index, default 0
#   sh sim/genesis/gpu.sh stop
#   sh sim/genesis/gpu.sh status
# Needs `TORCH=cu128 sh sim/genesis/setup.sh` once (a CUDA build of PyTorch). Logs: sim/genesis/work/{lab,arena}.log.
# For other computers, put a tunnel in front of each port (see README.md); this script does not open one.
cd "$(dirname "$0")"
GPU=${2:-0}
# WSL2: the NVIDIA driver's libcuda lives in /usr/lib/wsl/lib
[ -d /usr/lib/wsl/lib ] && export LD_LIBRARY_PATH=/usr/lib/wsl/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}
stop() {
  pkill -f "arena.server --backend gpu"
  pkill -f "server.py --urdf SO-ARM100"
  sleep 2
}
status() {
  echo "lab:   $(pgrep -f 'server.py --urdf SO-ARM100' || echo off)   arena: $(pgrep -f 'arena.server --backend gpu' || echo off)"
  command -v nvidia-smi > /dev/null && nvidia-smi --query-gpu=index,name,memory.used,utilization.gpu --format=csv,noheader
}
case "${1:-}" in
  start)
    [ -x .venv/bin/python ] || { echo "run setup first: TORCH=cu128 sh sim/genesis/setup.sh"; exit 1; }
    stop; mkdir -p work
    CUDA_VISIBLE_DEVICES=$GPU setsid .venv/bin/python -m arena.server --backend gpu --host 127.0.0.1 --port 8770 \
      > work/arena.log 2>&1 < /dev/null &
    CUDA_VISIBLE_DEVICES=$GPU setsid .venv/bin/python server.py --urdf SO-ARM100/Simulation/SO101/so101_new_calib.urdf \
      --backend cuda --host 127.0.0.1 --port 8765 > work/lab.log 2>&1 < /dev/null &
    i=0; while [ $i -lt 90 ] && ! grep -q "ready on" work/lab.log; do sleep 2; i=$((i + 1)); done
    grep -a "ready on" work/lab.log || { echo "lab did not start, see sim/genesis/work/lab.log"; tail -n 5 work/lab.log; }
    status;;
  stop) stop; status;;
  status) status;;
  *) echo "usage: sh sim/genesis/gpu.sh start [GPU] | stop | status"; exit 1;;
esac
