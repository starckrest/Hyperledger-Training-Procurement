#!/usr/bin/env bash
source "$(cd "$(dirname "$0")" && pwd)/lib/common.sh"
require_samples
for tool in docker jq openssl peer fabric-ca-client configtxlator; do require_command "$tool"; done
docker info >/dev/null 2>&1 || fail "Docker Desktop is not running or Docker is unavailable."
peer version
version="$(peer version | sed -n 's/^ Version: //p' | head -n 1 | sed 's/^v//')"
[[ "$version" == "2.5.16" ]] || fail "Expected Fabric peer 2.5.16; found ${version:-unknown}. Check $FABRIC_SAMPLES_DIR/bin."
printf 'Prerequisites look ready. Samples: %s\n' "$FABRIC_SAMPLES_DIR"
