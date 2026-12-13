#!/usr/bin/env bash
source "$(cd "$(dirname "$0")" && pwd)/lib/common.sh"
require_samples
for tool in fabric-ca-client peer jq configtxlator; do require_command "$tool"; done
[[ $# -eq 2 ]] || fail "Usage: $0 <org1|org2|org3> <identity-id>"
org="$1" id="$2"
org_settings "$org"
require_org_material
export FABRIC_CA_CLIENT_HOME="$CA_CLIENT_HOME"
fabric-ca-client revoke --url "https://localhost:$CA_PORT" --caname "$CA_NAME" -e "$id" --reason privilegewithdrawn --gencrl --mspdir "$ADMIN_MSP" --tls.certfiles "$ORG_TLS"

# Install the generated CRL in this org's local peer MSP.
mkdir -p "$ORG_DIR/msp/crls"
cp "$ADMIN_MSP/crls/crl.pem" "$ORG_DIR/msp/crls/crl.pem"
PEER_MSP="$ORG_DIR/peers/peer0.$DOMAIN/msp"
[[ -d "$PEER_MSP" ]] || fail "Peer local MSP is missing: $PEER_MSP"
mkdir -p "$PEER_MSP/crls"
cp "$ADMIN_MSP/crls/crl.pem" "$PEER_MSP/crls/crl.pem"

# Add the CRL to the channel Application MSP and submit the config update.
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export CORE_PEER_MSPCONFIGPATH="$ADMIN_MSP"
peer channel fetch config "$tmp/config.block" -c "$CHANNEL_NAME"
configtxlator proto_decode --input "$tmp/config.block" --type common.Block --output "$tmp/config_block.json"
jq '.data.data[0].payload.data.config' "$tmp/config_block.json" > "$tmp/config.json"
crl_b64="$(base64 < "$ORG_DIR/msp/crls/crl.pem" | tr -d '\n')"
jq --arg msp "$ORG_MSP" --arg crl "$crl_b64" '.channel_group.groups.Application.groups[$msp].values.MSP.value.config.revocation_list = (((.channel_group.groups.Application.groups[$msp].values.MSP.value.config.revocation_list // []) + [$crl]) | unique)' "$tmp/config.json" > "$tmp/modified_config.json"
configtxlator proto_encode --input "$tmp/config.json" --type common.Config --output "$tmp/original.pb"
configtxlator proto_encode --input "$tmp/modified_config.json" --type common.Config --output "$tmp/modified.pb"
configtxlator compute_update --channel_id "$CHANNEL_NAME" --original "$tmp/original.pb" --updated "$tmp/modified.pb" --output "$tmp/update.pb"
configtxlator proto_decode --input "$tmp/update.pb" --type common.ConfigUpdate --output "$tmp/update.json"
jq -n --arg channel "$CHANNEL_NAME" --slurpfile update "$tmp/update.json" '{payload:{header:{channel_header:{channel_id:$channel,type:2}},data:{config_update:$update[0]}}}' > "$tmp/envelope.json"
configtxlator proto_encode --input "$tmp/envelope.json" --type common.Envelope --output "$tmp/update_in_envelope.pb"
peer channel update -f "$tmp/update_in_envelope.pb" -c "$CHANNEL_NAME"
printf 'Revoked %s and submitted the CRL update to channel %s. Other peer MSPs should also be updated with this CRL.\n' "$id" "$CHANNEL_NAME"
