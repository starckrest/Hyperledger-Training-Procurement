#!/usr/bin/env bash
source "$(cd "$(dirname "$0")" && pwd)/lib/common.sh"
require_samples
require_command docker
docker info >/dev/null 2>&1 || fail "Start Docker Desktop before upgrading the chaincode."
alias_dir="$(mktemp -d /tmp/fabric-project.XXXXXX)"
trap 'rm -rf "$alias_dir"' EXIT
ditto "$PROJECT_ROOT/idc-token" "$alias_dir/idc-token"
cd "$TEST_NETWORK"
./network.sh deployCC -c "$CHANNEL_NAME" -ccn idc-token -ccp "$alias_dir/idc-token" -ccl javascript -ccv 1.1 -ccs 2 -ccep "OR('Org1MSP.peer','Org2MSP.peer')"
printf 'idc-token v1.1 sequence 2 deployed. The channel ledger was not reset.\n'
