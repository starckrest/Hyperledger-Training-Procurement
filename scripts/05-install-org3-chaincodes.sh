#!/usr/bin/env bash
source "$(cd "$(dirname "$0")" && pwd)/lib/common.sh"
require_samples
for tool in peer jq; do require_command "$tool"; done
org_settings org3
require_org_material

ORDERER_CA="$TEST_NETWORK/organizations/ordererOrganizations/example.com/orderers/orderer.example.com/msp/tlscacerts/tlsca.example.com-cert.pem"
[[ -f "$ORDERER_CA" ]] || fail "Orderer TLS CA not found: $ORDERER_CA"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

approve_chaincode() {
  local name="$1" source_dir="$2" collections="${3:-}" label="${1}_1.0"
  local package="$tmp/${name}.tar.gz" installed package_id

  # Reapproving an existing definition can create an invalid ledger update.
  # Query Org3's lifecycle state first so this script is safe to rerun.
  local approved approved_sequence
  approved="$(peer lifecycle chaincode queryapproved --channelID "$CHANNEL_NAME" --name "$name" --sequence 1 --output json 2>/dev/null || true)"
  approved_sequence="$(printf '%s' "$approved" | jq -r '.sequence // 0' 2>/dev/null || printf '0')"
  if [[ "$approved_sequence" =~ ^[0-9]+$ ]] && (( approved_sequence >= 1 )); then
    printf 'Org3 already has an approved %s definition at sequence %s; skipping approval.\n' "$name" "$approved_sequence"
    return 0
  fi

  installed="$(peer lifecycle chaincode queryinstalled --output json 2>/dev/null || printf '{\"installed_chaincodes\":[]}')"
  package_id="$(printf '%s' "$installed" | jq -r --arg label "$label" '.installed_chaincodes[]? | select(.label == $label) | .package_id' | head -n 1)"
  if [[ -z "$package_id" ]]; then
    peer lifecycle chaincode package "$package" --path "$source_dir" --lang node --label "$label"
    peer lifecycle chaincode install "$package"
    installed="$(peer lifecycle chaincode queryinstalled --output json)"
    package_id="$(printf '%s' "$installed" | jq -r --arg label "$label" '.installed_chaincodes[]? | select(.label == $label) | .package_id' | head -n 1)"
  fi
  [[ -n "$package_id" ]] || fail "Could not find installed package ID for $label"

  local args=(peer lifecycle chaincode approveformyorg -o localhost:7050 --ordererTLSHostnameOverride orderer.example.com --tls --cafile "$ORDERER_CA" --channelID "$CHANNEL_NAME" --name "$name" --version 1.0 --package-id "$package_id" --sequence 1 --signature-policy "OR('Org1MSP.peer','Org2MSP.peer')")
  if [[ -n "$collections" ]]; then args+=(--collections-config "$collections"); fi
  "${args[@]}"
  printf 'Approved %s v1.0 sequence 1 for Org3.\n' "$name"
}

approve_chaincode idc-token "$PROJECT_ROOT/idc-token"
approve_chaincode procurement "$PROJECT_ROOT/procurement" "$PROJECT_ROOT/config/collections_config.json"
printf 'Org3 can now endorse functions under the committed definitions.\n'
