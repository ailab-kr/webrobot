#!/bin/bash
# Run the three test levels; print a short summary of each.
cd "$(dirname "$0")/.."
echo "== unit (protocol, simulator)"
node --test test/sim.test.mjs 2>&1 | grep -E '^ℹ (pass|fail)|Hz'
echo "== bridge (Debian in unkernel under Node)"
timeout 600 node test/bridge.e2e.mjs 2>&1 | grep -E 'setup|loop_hz|sync_read_ok|PASS|FAIL'
echo "== web (headless Chromium)"
timeout 1500 node test/web.e2e.mjs 2>&1 | grep -E 'ok  |FAIL|PASS|wave.py|boot \+|error'
