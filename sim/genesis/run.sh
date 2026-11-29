#!/bin/sh
# Start the physics server: ws://HOST:8765 (the meshes on the same port). Extra arguments go to server.py, e.g.
#   sh run.sh --backend cuda          sh run.sh --host 0.0.0.0 --backend gpu
cd "$(dirname "$0")"
. .venv/bin/activate
exec python server.py --urdf SO-ARM100/Simulation/SO101/so101_new_calib.urdf "$@"
