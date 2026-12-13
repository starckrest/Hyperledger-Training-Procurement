#!/usr/bin/env bash
source "$(cd "$(dirname "$0")" && pwd)/lib/common.sh"
require_samples
require_command docker
docker info >/dev/null 2>&1 || fail "Start Docker Desktop, then rerun this script."
cd "$TEST_NETWORK"
./network.sh up createChannel -c "$CHANNEL_NAME" -ca
