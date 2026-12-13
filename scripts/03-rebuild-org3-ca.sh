#!/usr/bin/env bash
source "$(cd "$(dirname "$0")" && pwd)/lib/common.sh"
require_samples
for tool in docker peer fabric-ca-client jq configtxlator; do require_command "$tool"; done
docker info >/dev/null 2>&1 || fail "Start Docker Desktop before rebuilding Org3."

org_settings org3
[[ -d "$ORG_DIR" ]] || fail "Org3 material is not present. Use scripts/03-onboard-org3.sh for a new Org3."
[[ ! -f "$ORG_TLS" ]] || fail "The Org3 CA TLS certificate already exists; use scripts/03-onboard-org3.sh instead."

# Verify that Org1 and Org2 have the live channel before touching Org3.
for org in org1 org2; do
  org_settings "$org"
  CORE_PEER_MSPCONFIGPATH="$ADMIN_MSP" peer channel getinfo -c "$CHANNEL_NAME" >/dev/null \
    || fail "$org cannot read channel $CHANNEL_NAME; stopping before changing Org3."
done
org_settings org3
CORE_PEER_MSPCONFIGPATH="$ADMIN_MSP" peer channel getinfo -c "$CHANNEL_NAME" >/dev/null \
  || fail "Org3 does not appear to be joined to $CHANNEL_NAME; stopping before changing its identity."

stamp="$(date '+%Y%m%d-%H%M%S')"
backup_dir="$PROJECT_ROOT/.local/org3-cryptogen-backup-$stamp"
[[ ! -e "$backup_dir" ]] || fail "Backup path already exists: $backup_dir"
mkdir -p "$PROJECT_ROOT/.local"
chmod 700 "$PROJECT_ROOT/.local"

# Remove only Org3's peer container and its ledger volume. Avoid compose-down
# project-name ambiguity when the compose files are addressed by absolute path.
peer_container=peer0.org3.example.com
docker inspect "$peer_container" >/dev/null 2>&1 || fail "Org3 peer container was not found; stopping rather than guessing which ledger volume to remove."
ledger_volume="$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/hyperledger/production"}}{{.Name}}{{end}}{{end}}' "$peer_container")"
[[ -n "$ledger_volume" ]] || fail "Could not identify the ledger volume mounted by $peer_container; stopping before changing Org3."
docker rm -f "$peer_container"
docker volume rm "$ledger_volume"

mv "$ORG_DIR" "$backup_dir"
chmod -R go-rwx "$backup_dir"
printf 'Saved the previous Org3 cryptogen material at %s\n' "$backup_dir"

cd "$TEST_NETWORK/addOrg3"
./addOrg3.sh up -c "$CHANNEL_NAME" -ca

[[ -f "$ORG_TLS" ]] || fail "Org3 CA setup returned without creating $ORG_TLS. Previous material is preserved at $backup_dir."
[[ -f "$ADMIN_MSP/signcerts/cert.pem" ]] || fail "New Org3 admin MSP was not created. Previous material is preserved at $backup_dir."

"$PROJECT_ROOT/scripts/02-enroll-users.sh" org3
"$PROJECT_ROOT/scripts/05-install-org3-chaincodes.sh"
printf 'Org3 now uses CA-issued identities, has rejoined %s, and has the committed chaincodes installed and approved.\n' "$CHANNEL_NAME"
printf 'The old Org3 cryptogen material remains in %s as a private backup.\n' "$backup_dir"
