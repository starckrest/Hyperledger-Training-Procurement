#!/usr/bin/env bash
source "$(cd "$(dirname "$0")" && pwd)/lib/common.sh"
require_samples
require_command fabric-ca-client
ensure_secret_file

enroll_user() {
  local org="$1" id="$2" role="$3" dept="$4" pass_var="PASS_$2" password
  org_settings "$org"
  require_org_material
  [[ -f "$CA_REGISTRAR_MSP/signcerts/cert.pem" ]] || fail "CA registrar certificate is missing: $CA_REGISTRAR_MSP/signcerts/cert.pem. Start the Fabric test network first."
  [[ -d "$CA_REGISTRAR_MSP/keystore" ]] || fail "CA registrar key directory is missing: $CA_REGISTRAR_MSP/keystore. Start the Fabric test network first."
  password="${!pass_var}"
  export FABRIC_CA_CLIENT_HOME="$CA_CLIENT_HOME"
  local msp="$ORG_DIR/users/$id@$DOMAIN/msp"
  if [[ -f "$msp/signcerts/cert.pem" ]]; then
    printf 'Already enrolled: %s at %s\n' "$id" "$org"
    return
  fi
  local output
  if ! output="$(fabric-ca-client register --url "https://localhost:$CA_PORT" --caname "$CA_NAME" --id.name "$id" --id.secret "$password" --id.type client --id.affiliation "$AFFILIATION" --id.attrs "role=$role:ecert,department=$dept:ecert" --mspdir "$CA_REGISTRAR_MSP" --tls.certfiles "$ORG_TLS" 2>&1)"; then
    if [[ "$output" != *"already registered"* ]]; then printf '%s\n' "$output" >&2; fail "Registration failed for $id ($org)."; fi
  else
    printf '%s\n' "$output"
  fi
  fabric-ca-client enroll -u "https://$id:$password@localhost:$CA_PORT" --caname "$CA_NAME" --enrollment.attrs "role,department" --mspdir "$msp" --tls.certfiles "$ORG_TLS"
  printf 'Enrolled %s at %s (role=%s, department=%s)\n' "$id" "$org" "$role" "$dept"
}

target="${1:-all}"
case "$target" in
  all|org1|org2|org3) ;;
  *) fail "Usage: $0 [all|org1|org2|org3]" ;;
esac
if [[ "$target" == all || "$target" == org1 ]]; then
  enroll_user org1 sales sales sales
  enroll_user org1 logistics logistics logistics
fi
if [[ "$target" == all || "$target" == org2 ]]; then
  enroll_user org2 procurement procurement procurement
  enroll_user org2 finance finance finance
fi
if [[ "$target" == org3 ]]; then
  enroll_user org3 qa qa quality
  enroll_user org3 audit audit audit
fi
"$(cd "$(dirname "$0")" && pwd)/07-import-wallet-identities.sh" "$target"
printf 'Enrollment secrets are stored with owner-only permissions in %s/.local/ca-user-secrets.env\n' "$PROJECT_ROOT"
