#!/bin/sh
# Starts the Firestore and Authentication emulators, runs one script against
# them, and shuts them down. Nothing here can reach the real project: the apps
# are pointed at these emulators and every other address is blocked (harness.mjs).
#
#   tests/e2e/run.sh entregas.e2e.mjs
#
# Needs `npm install` to have been run once in tests/rules (the emulators and
# the Firebase SDK come from there) and Playwright with Chromium.
set -e
cd "$(dirname "$0")"
exec ../rules/node_modules/.bin/firebase emulators:exec --only firestore,auth --project demo-aguila "node $*"
