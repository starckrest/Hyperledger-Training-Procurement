#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if [[ -f "$PROJECT_ROOT/.env" ]]; then
  # shellcheck disable=SC1091
  source "$PROJECT_ROOT/.env"
fi
FABRIC_SAMPLES_DIR="${FABRIC_SAMPLES_DIR:-$HOME/Desktop/HyperledgerTraining/fabric-samples}"
CHANNEL_NAME="${CHANNEL_NAME:-procurementchannel}"
TEST_NETWORK="$FABRIC_SAMPLES_DIR/test-network"
export PATH="$FABRIC_SAMPLES_DIR/bin:$PATH"
export FABRIC_CFG_PATH="${FABRIC_CFG_PATH:-$FABRIC_SAMPLES_DIR/config}"

fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
require_command() { command -v "$1" >/dev/null 2>&1 || fail "Required command not found: $1"; }
require_samples() { [[ -d "$TEST_NETWORK" ]] || fail "Cannot find Fabric test-network at $TEST_NETWORK. Set FABRIC_SAMPLES_DIR in .env."; }

org_settings() {
  local org="$1"
  case "$org" in
    org1) ORG_MSP=Org1MSP; DOMAIN=org1.example.com; CA_PORT=7054; PEER_ADDRESS=localhost:7051; AFFILIATION=org1; CA_NAME=ca-org1; CA_CONTAINER=ca_org1; ORG_TLS="$TEST_NETWORK/organizations/fabric-ca/org1/ca-cert.pem" ;;
    org2) ORG_MSP=Org2MSP; DOMAIN=org2.example.com; CA_PORT=8054; PEER_ADDRESS=localhost:9051; AFFILIATION=org2; CA_NAME=ca-org2; CA_CONTAINER=ca_org2; ORG_TLS="$TEST_NETWORK/organizations/fabric-ca/org2/ca-cert.pem" ;;
    org3) ORG_MSP=Org3MSP; DOMAIN=org3.example.com; CA_PORT=11054; PEER_ADDRESS=localhost:11051; AFFILIATION=org3; CA_NAME=ca-org3; CA_CONTAINER=ca_org3; ORG_TLS="$TEST_NETWORK/addOrg3/fabric-ca/org3/tls-cert.pem" ;;
    *) fail "Unknown organization '$org' (use org1, org2, or org3)." ;;
  esac
  ORG_DIR="$TEST_NETWORK/organizations/peerOrganizations/$DOMAIN"
  ADMIN_MSP="$ORG_DIR/users/Admin@$DOMAIN/msp"
  # The sample's Admin@org MSP is a channel administrator. CA registration
  # must instead be signed by the CA registrar identity enrolled at ORG_DIR/msp.
  CA_REGISTRAR_MSP="$ORG_DIR/msp"
  if [[ "$org" == "org3" ]]; then
    # addOrg3.sh stores the Org3 CA client config beside the Org3 organization MSP.
    CA_CLIENT_HOME="$ORG_DIR"
  else
    CA_CLIENT_HOME="$TEST_NETWORK/organizations/fabric-ca/$org"
  fi
  export CORE_PEER_LOCALMSPID="$ORG_MSP"
  export CORE_PEER_MSPCONFIGPATH="$ADMIN_MSP"
  export CORE_PEER_ADDRESS="$PEER_ADDRESS"
  export CORE_PEER_TLS_ENABLED=true
  export CORE_PEER_TLS_ROOTCERT_FILE="$ORG_DIR/peers/peer0.$DOMAIN/tls/ca.crt"
}

require_org_material() {
  [[ -d "$ADMIN_MSP" ]] || fail "Admin MSP is missing for $ORG_MSP. Start/onboard this organization first."
  [[ -f "$ORG_TLS" ]] || fail "CA TLS certificate is missing: $ORG_TLS"
}

ensure_secret_file() {
  local dir="$PROJECT_ROOT/.local" file="$PROJECT_ROOT/.local/ca-user-secrets.env"
  mkdir -p "$dir"
  chmod 700 "$dir"
  if [[ ! -f "$file" ]]; then
    require_command openssl
    umask 077
    {
      for id in sales logistics procurement finance qa audit; do
        printf 'PASS_%s=%q\n' "$id" "$(openssl rand -hex 24)"
      done
    } > "$file"
  fi
  chmod 600 "$file"
  # shellcheck disable=SC1090
  source "$file"
}
