#!/bin/bash
# Run a probe script under WSL's Node from the project directory.
cd "$(dirname "$0")/.."
grep -q '"type": "module"' package.json || sed -i 's/"type": "commonjs"/"type": "module"/' package.json
timeout "${TIMEOUT:-600}" node "$@" 2>&1 | tail -"${TAIL:-40}"
