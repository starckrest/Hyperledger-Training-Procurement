#!/usr/bin/env bash
source "$(cd "$(dirname "$0")" && pwd)/lib/common.sh"
require_samples
require_command node

target="${1:-all}"
case "$target" in all|org1|org2|org3) ;; *) fail "Usage: $0 [all|org1|org2|org3]" ;; esac

import_identity() {
  local org="$1" id="$2"
  org_settings "$org"
  local msp="$ORG_DIR/users/$id@$DOMAIN/msp"
  [[ -f "$msp/signcerts/cert.pem" && -d "$msp/keystore" ]] || {
    printf 'Skipping %s/%s: enrolled MSP material not found.\n' "$org" "$id"
    return 0
  }
  local key
  key="$(find "$msp/keystore" -maxdepth 1 -type f \( -name '*_sk' -o -name '*.pem' \) -print -quit)"
  [[ -n "$key" ]] || fail "Private key not found for $org/$id."
  WALLET_DIR="$PROJECT_ROOT/.local/wallets" \
    node - "$org" "$id" "$ORG_MSP" "$DOMAIN" "$PEER_ADDRESS" "peer0.$DOMAIN" "$ORG_DIR/peers/peer0.$DOMAIN/tls/ca.crt" "$msp/signcerts/cert.pem" "$key" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const [orgName, userId, mspId, domain, endpoint, tlsServerName, tlsRootCertPath, certPath, keyPath] = process.argv.slice(2);
const dir = process.env.WALLET_DIR;
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
fs.chmodSync(dir, 0o700);
const walletPath = path.join(dir, `${orgName}-${userId}.id`);
const identity = {
  label: `${orgName}-${userId}`,
  mspId,
  credentials: {
    certificate: fs.readFileSync(certPath, 'utf8'),
    privateKey: fs.readFileSync(keyPath, 'utf8'),
  },
  metadata: {
    orgName, userId, domain, endpoint, tlsServerName, tlsRootCertPath,
    role: userId === 'qa' ? 'qa' : userId === 'audit' ? 'audit' : userId,
  },
};
fs.writeFileSync(walletPath, `${JSON.stringify(identity, null, 2)}\n`, { mode: 0o600 });
fs.chmodSync(walletPath, 0o600);
console.log(`Imported wallet identity ${orgName}/${userId} -> ${walletPath}`);
NODE
}

if [[ "$target" == all || "$target" == org1 ]]; then
  import_identity org1 sales
  import_identity org1 logistics
fi
if [[ "$target" == all || "$target" == org2 ]]; then
  import_identity org2 procurement
  import_identity org2 finance
fi
if [[ "$target" == all || "$target" == org3 ]]; then
  import_identity org3 qa
  import_identity org3 audit
fi
