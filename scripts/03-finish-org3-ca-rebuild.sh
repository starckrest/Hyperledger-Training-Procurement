#!/usr/bin/env bash
source "$(cd "$(dirname "$0")" && pwd)/lib/common.sh"
require_samples
for tool in docker peer fabric-ca-client jq configtxlator; do require_command "$tool"; done
docker info >/dev/null 2>&1 || fail "Start Docker Desktop before finishing the Org3 rebuild."

org_settings org3
require_org_material
backup_dir="$(find "$PROJECT_ROOT/.local" -maxdepth 1 -type d -name 'org3-cryptogen-backup-*' -print | sort | tail -n 1)"
[[ -n "$backup_dir" ]] || fail "Could not find the backup of the previous Org3 cryptogen material."

# The MSP update and peer join already completed in the previous run. Confirm
# Org3 can read the channel before proceeding; do not resubmit that update.
for org in org1 org2; do
  org_settings "$org"
  CORE_PEER_MSPCONFIGPATH="$ADMIN_MSP" peer channel getinfo -c "$CHANNEL_NAME" >/dev/null \
    || fail "$org cannot read channel $CHANNEL_NAME; stopping before continuing Org3 setup."
done

export FABRIC_CFG_PATH="$FABRIC_SAMPLES_DIR/config"
cd "$TEST_NETWORK"
export TEST_NETWORK_HOME="$TEST_NETWORK"
export OVERRIDE_ORG=""
export VERBOSE=false
# shellcheck disable=SC1091
source "$TEST_NETWORK/scripts/envVar.sh"
setGlobals 3
peer channel getinfo -c "$CHANNEL_NAME" >/dev/null \
  || fail "Org3 cannot read $CHANNEL_NAME yet. Do not retry the MSP update; share this error so we can resume the join safely."

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
peer channel fetch config "$tmp/current.block" -o localhost:7050 \
  --ordererTLSHostnameOverride orderer.example.com -c "$CHANNEL_NAME" \
  --tls --cafile "$ORDERER_CA"
configtxlator proto_decode --input "$tmp/current.block" --type common.Block --output "$tmp/current.json"
jq '.data.data[0].payload.data.config' "$tmp/current.json" > "$tmp/config.json"
if jq -e '(.channel_group.groups.Application.groups.Org3MSP.values.AnchorPeers.value.anchor_peers // []) | any(.host == "peer0.org3.example.com" and .port == 11051)' "$tmp/config.json" >/dev/null; then
  printf 'Org3 anchor peer is already configured.\n'
else
  "$TEST_NETWORK/scripts/setAnchorPeer.sh" 3 "$CHANNEL_NAME"
fi

"$PROJECT_ROOT/scripts/02-enroll-users.sh" org3
"$PROJECT_ROOT/scripts/05-install-org3-chaincodes.sh"
printf 'Org3 CA rebuild completed for channel %s. Previous cryptogen material remains backed up at %s\n' "$CHANNEL_NAME" "$backup_dir"
