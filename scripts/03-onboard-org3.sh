#!/usr/bin/env bash
source "$(cd "$(dirname "$0")" && pwd)/lib/common.sh"
require_samples
require_command docker
docker info >/dev/null 2>&1 || fail "Start Docker Desktop, then rerun this script."
ADD_ORG3="$TEST_NETWORK/addOrg3/addOrg3.sh"
[[ -f "$ADD_ORG3" ]] || fail "Org3 script not found: $ADD_ORG3"
org_settings org3
if [[ ! -d "$ORG_DIR" ]]; then
  cd "$(dirname "$ADD_ORG3")"
  ./addOrg3.sh up -c "$CHANNEL_NAME" -ca
elif [[ ! -f "$ORG_TLS" ]]; then
  fail "Org3 already exists without its Fabric CA TLS certificate. If it was first generated with cryptogen, run scripts/03-rebuild-org3-ca.sh to replace Org3 identity and update its channel MSP."
else
  require_org_material
  if CORE_PEER_MSPCONFIGPATH="$ADMIN_MSP" peer channel getinfo -c "$CHANNEL_NAME" >/dev/null 2>&1; then
    printf 'Org3 is already joined to channel %s; skipping channel update.\n' "$CHANNEL_NAME"
  else
    cd "$(dirname "$ADD_ORG3")"
    ./addOrg3.sh up -c "$CHANNEL_NAME" -ca
  fi
fi
"$PROJECT_ROOT/scripts/02-enroll-users.sh" org3
printf 'Org3 is onboarded. Ensure its peer has the application chaincodes installed and approved before use.\n'
