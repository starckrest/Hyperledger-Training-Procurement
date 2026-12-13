# Industrial Equipment Procurement and Payment System — Phase 1

This folder contains Phase 1 setup files for Hyperledger Fabric 2.5.16 on macOS. The scripts use the Fabric sample test network as their local-network foundation. Creating these files does not start Docker or change a running network.

## Before you start

- Install and start Docker Desktop.
- Keep the Hyperledger Fabric `fabric-samples` directory and its `bin` tools on this Mac.
- Ensure the samples and tools are version 2.5.16. The default path in `.env.example` is `~/Desktop/HyperledgerTraining/fabric-samples`.
- Install `jq` (for example, `brew install jq`).
- Open this project folder in VS Code, then use its integrated terminal.

## Initial setup

From this project folder, run these commands one at a time:

```sh
cp .env.example .env
```

Edit `.env` if your `fabric-samples` directory is in a different location. Then:

```sh
chmod +x scripts/*.sh
scripts/00-check-prereqs.sh
scripts/01-network-up.sh
scripts/02-enroll-users.sh all
```

`01-network-up.sh` creates the sample network and channel named by `CHANNEL_NAME` (default `procurementchannel`). It does not reset an existing network. User enrollment passwords are generated locally and stored in the ignored `.local/ca-user-secrets.env` file with owner-only permissions. Keep that file private; back it up securely if those identities must be reenrolled later. `02-enroll-users.sh` also imports the resulting certificates and signing keys into the ignored `.local/wallets/` file-system wallet, where wallet files are restricted to the local user. To import identities enrolled earlier, run `scripts/07-import-wallet-identities.sh all`.

## Org3 onboarding

After Org1 and Org2 have used the channel, onboard Org3 with:

```sh
scripts/03-onboard-org3.sh
```

This invokes the sample repository's `test-network/addOrg3/addOrg3.sh` and enrolls Org3's sample identities. Org3's peers will need the chaincode definition and application setup from a later phase before they can invoke the application.

## Revoke an identity

For example, to revoke the `sales` identity at Org1:

```sh
scripts/04-revoke-user.sh org1 sales
```

The script asks the CA to revoke the identity and generate a CRL, then submits the CRL in a channel configuration update. A channel update affects channel members, but administrators must also distribute the CRL to every relevant peer's local MSP and restart or refresh peer processes as their deployment requires. Validate the generated CRL and channel update against your Fabric CA/test-network version before using this workflow in a production environment.

## Phase 1 contents

- `scripts/00-check-prereqs.sh`: checks tools, Docker, samples path, and Fabric peer version.
- `scripts/01-network-up.sh`: starts the sample network and creates the channel.
- `scripts/02-enroll-users.sh`: registers and enrolls department identities with `role` and `department` enrollment attributes.
- `scripts/03-onboard-org3.sh`: adds the third organization using the Fabric sample script.
- `scripts/04-revoke-user.sh`: revokes an identity and submits the generated CRL as a channel configuration update.
- `scripts/07-import-wallet-identities.sh`: imports already enrolled identities into the local, Git-ignored Fabric Gateway wallet.
- `config/collections_config.json`: private collection for commercial terms, readable and writable by Org1 and Org2 members.

Identity mapping in this initial setup:

| Organization | Identity | Role | Department |
| --- | --- | --- | --- |
| Org1 | `sales` | `sales` | `sales` |
| Org1 | `logistics` | `logistics` | `logistics` |
| Org2 | `procurement` | `procurement` | `procurement` |
| Org2 | `finance` | `finance` | `finance` |
| Org3 | `qa` | `qa` | `quality` |
| Org3 | `audit` | `audit` | `audit` |

The supplied collection config is for a later chaincode deployment step; Phase 1 does not yet define or deploy the application chaincode.
