#!/bin/bash
cd "$(dirname "$0")/.."
npm install 2>&1 | tail -1
grep -m2 '"name"' package-lock.json
