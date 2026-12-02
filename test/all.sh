#!/bin/bash
# Run the three test levels; print a short summary of each.
cd "$(dirname "$0")/.."
echo "== unit (protocol, simulator)"
node --test test/sim.test.mjs 2>&1 | grep -E '^ℹ (pass|fail)|Hz'
node --test test/job.test.mjs 2>&1 | grep -E '^ℹ (pass|fail)'
echo "== robot station (JOB programs as Python on simulated arms, teaching with the leader)"
timeout 600 node test/jobkit.e2e.mjs 2>&1 | grep -E 'ok  |FAIL|PASS'
echo "== bridge (Debian in unkernel under Node)"
timeout 600 node test/bridge.e2e.mjs 2>&1 | grep -E 'setup|loop_hz|sync_read_ok|PASS|FAIL'
echo "== safety (wave.py on an arm away from the middle)"
timeout 600 node test/wave.safety.e2e.mjs 2>&1 | grep -E 'ok  |FAIL|PASS|wave.py'
timeout 600 node test/clamp.e2e.mjs 2>&1 | grep -E 'PASS|FAIL'
echo "== real-arm paths (a serial port that fails now and then; two arms; calibration by hand)"
timeout 600 node test/bridge.faults.e2e.mjs 2>&1 | grep -E 'PASS|FAIL'
FAULT_EVERY=50 timeout 600 node test/teleop.e2e.mjs 2>&1 | grep -E 'teleop|exit|PASS|FAIL'
timeout 900 node test/calibrate.e2e.mjs 2>&1 | grep -E 'reads|teleop|folded|PASS|FAIL'
echo "== imitation learning (record demos, train with sim/genesis/arena/learn.py, run the policy; LEARN_PY = a python with torch)"
timeout 900 node test/learn.e2e.mjs 2>&1 | grep -E 'trained|follows|PASS|FAIL'
echo "== lessons (guest/lessons against the simulator, under Node)"
timeout 900 node test/lessons.e2e.mjs 2>&1 | grep -E 'ok  |FAIL|PASS|skip'
echo "== web (headless Chromium: 3D view, lessons, editor, stop)"
timeout 1500 node test/web.e2e.mjs 2>&1 | grep -E 'ok  |FAIL|PASS|cube at|boot \+|error'
echo "== MCP link (an MCP client drives the page through tools/webrobot-mcp.mjs)"
timeout 600 node test/mcp.e2e.mjs 2>&1 | grep -E 'ok  |FAIL|PASS|error'
