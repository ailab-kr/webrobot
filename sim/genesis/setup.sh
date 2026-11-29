#!/bin/sh
# One-time setup of the physics server, all inside sim/genesis/: a Python venv (.venv) with PyTorch and Genesis World,
# and the SO-101 description (URDF + meshes) from TheRobotStudio/SO-ARM100 (Apache-2.0). Nothing is installed system-wide.
#   TORCH=cpu (default) | rocm6.4 | cu126 ...   which PyTorch build to install (https://pytorch.org/get-started/locally/)
set -e
cd "$(dirname "$0")"
PY=${PYTHON:-python3}
$PY -c 'import sys; assert (3, 12) <= sys.version_info[:2] < (3, 15), "Genesis World needs Python 3.12 to 3.14"'
[ -d .venv ] || $PY -m venv .venv
. .venv/bin/activate
python -m pip install -q --upgrade pip
python -m pip install -q torch --index-url "https://download.pytorch.org/whl/${TORCH:-cpu}"
python -m pip install -q genesis-world websockets
if [ ! -d SO-ARM100 ]; then
  git clone -q --depth 1 --filter=blob:none --sparse https://github.com/TheRobotStudio/SO-ARM100.git
  (cd SO-ARM100 && git sparse-checkout set Simulation/SO101)
fi
python -c "import torch, genesis; print('ready: torch', torch.__version__, '/ genesis', genesis.__version__)"
