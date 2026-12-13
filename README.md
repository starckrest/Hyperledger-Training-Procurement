# Industrial Equipment Procurement and Payment System

A Hyperledger Fabric study project that records equipment and purchase-order state, keeps commercial prices in a private data collection, and settles approved purchases with IndustrialCoin (IDC).

> **Study network only.** The acceptance runner writes permanent ledger transactions, onboards Org3, restarts an Org1 peer, upgrades the token chaincode, and can optionally revoke the logistics identity. Use a fresh disposable network and back up anything you care about first. The runner never removes the network or its ledger data.

## Project layout

```text
Hyperledger Assignment/
├── api/                         Express REST API and acceptance runner
│   ├── src/                     Fabric Gateway, identity, event, and HTTP code
│   ├── postman_collection.json  API request examples
│   └── test-acceptance.js        Real-ledger acceptance cases
├── config/collections_config.json
├── idc-token/                   IDC account-based token chaincode
├── procurement/                 Equipment and purchase-order chaincode
├── scripts/                     macOS/Bash setup, enrollment, and operations
│   └── lib/common.sh             Shared Fabric path and identity helpers
├── .env.example                 Local path/channel defaults (copy to .env)
├── .gitignore                   Excludes keys, MSP material, local state, and dependencies
└── README.md
```

## Requirements

- macOS with Docker Desktop running.
- Fabric samples and binaries installed at `$HOME/Desktop/HyperledgerTraining/fabric-samples` (or set `FABRIC_SAMPLES_DIR`). The project scripts expect Fabric peer 2.5.16.
- Node.js 22 or newer and npm.
- `jq`, `openssl`, `fabric-ca-client`, `peer`, and `configtxlator` on `PATH`; the project scripts add the Fabric samples `bin` directory to `PATH`.
- The Fabric samples test network, including its Org1, Org2, and Org3 CA definitions.

Set local defaults:

```bash
cd "$HOME/Desktop/Hyperledger Assignment"
cp .env.example .env
```

Edit `.env` if your Fabric samples directory or channel differs. `.env`, CA credentials, certificates, private keys, MSP directories, `.local/`, and `node_modules/` are ignored by Git. Never commit enrolled private keys or generated CA passwords. After enrollment, `02-enroll-users.sh` imports each enrolled identity into a local file-system wallet under `.local/wallets/` with owner-only directory and file permissions. If identities were enrolled before this wallet import was added, run `./scripts/07-import-wallet-identities.sh all` (or select `org1`, `org2`, or `org3`).

## Start the network and deploy chaincodes

Check the local tools and Docker:

```bash
./scripts/00-check-prereqs.sh
```

Start the Fabric sample network and create the channel:

```bash
./scripts/01-network-up.sh
```

Enroll the six application identities:

```bash
./scripts/02-enroll-users.sh
```

Deploy the two Node chaincodes from Fabric's `test-network` directory. The `deployCC` wrapper packages, installs, approves, and commits each definition at version 1.0 sequence 1.

```bash
cd "$HOME/Desktop/HyperledgerTraining/fabric-samples/test-network"
PROJECT="$HOME/Desktop/Hyperledger Assignment"
ALIAS="$(mktemp -d /tmp/fabric-project.XXXXXX)"
trap 'rm -rf "$ALIAS"' EXIT
ditto "$PROJECT/idc-token" "$ALIAS/idc-token"
ditto "$PROJECT/procurement" "$ALIAS/procurement"
cp "$PROJECT/config/collections_config.json" "$ALIAS/collections_config.json"
./network.sh deployCC -c procurementchannel -ccn idc-token -ccp "$ALIAS/idc-token" -ccl javascript -ccv 1.0 -ccs 1 -ccep "OR('Org1MSP.peer','Org2MSP.peer')"
./network.sh deployCC -c procurementchannel -ccn procurement -ccp "$ALIAS/procurement" -ccl javascript -ccv 1.0 -ccs 1 -ccep "OR('Org1MSP.peer','Org2MSP.peer')" -cccg "$ALIAS/collections_config.json"
```

The Fabric sample's `network.sh` forwards these values without preserving spaces in paths, so the commands make temporary copies under a space-free path. Those copies are removed when the shell exits.

If you use a channel name other than `procurementchannel`, configure the same `CHANNEL_NAME` in the project `.env` and replace it in these commands.

## Run the API

In a terminal:

```bash
cd "$HOME/Desktop/Hyperledger Assignment/api"
npm install
npm start
```

The service listens at `http://127.0.0.1:3000`. Check `GET /api/healthz`. Requests select a local wallet identity using `X-Org` and `X-User-Id` headers; this is for a local demonstration, not a production login design. The API reads the certificate and signing key from the file-system wallet and uses them with Fabric Gateway. See [api/README.md](api/README.md) and [the Postman collection](api/postman_collection.json) for routes and examples.

### Visual learning console

With the API running, open `http://127.0.0.1:3000` in your browser. The console shows the procurement lifecycle, current public ledger state, Org1/Org2 token balances, private agreement access, Fabric events, and transaction IDs. Use a new equipment and purchase-order ID for each practice run because successful actions are committed to the channel and cannot be undone from the UI. Org3 must already be joined and its QA identity enrolled before you can use the inspection action.

The initial IDC distribution is 3,000,000 tokens to Org2 and zero to Org1. In Postman, call `POST /api/token/initialize` as `Org2MSP` user `finance` once. The acceptance runner initializes it if it has not already been initialized.

## Org3 onboarding

Org3 must join the channel, enroll QA/audit identities, and approve the already committed chaincode definitions before it can endorse or invoke them:

```bash
cd "$HOME/Desktop/Hyperledger Assignment"
./scripts/03-onboard-org3.sh
./scripts/05-install-org3-chaincodes.sh
```

The onboarding script detects when Org3 has already joined and then only completes missing user enrollments. This is useful if channel onboarding succeeded but enrollment stopped partway through.

If Org3 was first created with cryptogen, passing `-ca` later does not convert its existing MSP. For that case, run `bash ./scripts/03-rebuild-org3-ca.sh`. It backs up the old Org3 material under ignored `.local/`, removes only the Org3 peer container and its local ledger volume, and regenerates Org3 with Fabric CA. If Fabric rejects the MSP update because the old Org3 admin must sign it, resume with `bash ./scripts/03-finish-org3-ca-rebuild.sh`; this uses the saved old admin identity to authorize the update, then rejoins, enrolls QA/audit, and approves the already committed chaincodes. Org1, Org2, the orderers, and their channel ledgers remain in place; the Org3 peer replays channel blocks from the orderer.

Joining Org3 lets its peers receive public channel blocks. Historical public state can be queried after its peer catches up. Private collection values are governed separately: Org3 is not a member of `commercialTerms`, so the collection does not give it past or future commercial prices. The approval script installs both packages on Org3 and approves the channel's current v1.0/sequence 1 definitions.

## Acceptance runner

The suite uses fixed IDs such as `EQ001` and `PO001`, so run it against a fresh study channel. Start both chaincodes, enroll the identities, and start the API first. Then, from `api/`:

```bash
npm run acceptance
```

It exercises the required successful and rejected scenarios, writes a transaction ID (or the proposal rejection) to each log line, subscribes to an event, brings Org3 online, and restarts `peer0.org1.example.com` without deleting its ledger volume. It then deploys IDC v1.1 at sequence 2. These operations change the ledger and containers. It does not run `network.sh down`.

Certificate revocation changes identity/channel configuration. The runner skips it by default; to include it on a disposable network, set:

```bash
ACCEPTANCE_REVOKE_LOGISTICS=1 npm run acceptance
```

Revocation is the final step because the logistics certificate becomes unusable after the CRL update. In a production rollout, distribute the CRL to all relevant peer MSPs and update channel MSP configuration through a reviewed operational procedure. The sample helper makes a channel update for the local test network.

### Acceptance cases

1. Register EQ001.
2. Create a private purchase order as Org2.
3. Read its private agreement as Org1.
4. Read its private agreement as Org2.
5. Inspect dispatched equipment as Org3 QA.
6. Settle payment after approval.
7. Transfer ownership after payment.
8. Read equipment history.
9. Onboard Org3 without resetting the channel.
10. Query historical public records as Org3.
11. Restart an Org1 peer and verify it recovers.
12. Reject duplicate equipment registration.
13. Reject equipment registration by Org3.
14. Reject private agreement access by Org3.
15. Reject inspection before dispatch.
16. Reject inspection by Org1 sales.
17. Reject payment before approval.
18. Reject payment for QA-rejected equipment.
19. Reject payment when Org2's token balance is insufficient.
20. Reject repeat payment.
21. Reject ownership transfer before payment.
22. Reject unauthorized token minting.

The suite also demonstrates an endorsement-policy failure, an event notification, a concurrent MVCC conflict, a chaincode upgrade, and (only when explicitly enabled) certificate revocation. Each scenario includes the transaction ID where the Gateway exposes one.

## Architecture

```mermaid
flowchart LR
  Users[Sales, logistics, procurement, finance, QA, audit] --> API[Express REST API]
  API --> GW[Fabric Gateway client]
  GW --> P1[Org1 peer]
  GW --> P2[Org2 peer]
  GW --> P3[Org3 peer]
  P1 --> CH[Channel ledger and ordering service]
  P2 --> CH
  P3 --> CH
  CH --> IDC[idc-token chaincode]
  CH --> PC[procurement chaincode]
  PC --> PDC[(commercialTerms private data collection)]
  CA[Fabric CAs and MSP identities] --> P1
  CA --> P2
  CA --> P3
  API -. filtered chaincode events .-> Users
```

### Procurement sequence

```mermaid
sequenceDiagram
  actor Sales as Org1 Sales
  actor Buyer as Org2 Procurement/Finance
  actor QA as Org3 QA
  participant P as Procurement chaincode
  participant IDC as IDC chaincode

  Sales->>P: Register equipment
  Buyer->>P: Create PO + transient commercial terms
  Note over P: Price is stored in Org1/Org2 private collection
  Sales->>P: Agree terms
  Sales->>P: Dispatch equipment
  QA->>P: Inspect and approve
  Buyer->>P: Settle payment
  P->>IDC: Invoke Transfer within same channel transaction
  Note over P,IDC: Both chaincode writes validate atomically
  Sales->>P: Transfer ownership after payment
```

## Design notes and technical answers

### Fabric identities, MSPs, channels, and access control

A certificate authority enrolls clients and issues identity certificates. The MSP defines which certificate roots and organizational identities a peer or channel accepts. A channel provides a ledger and membership boundary; its members can see public block data. A private data collection narrows the distribution of selected values among channel members while their hashes remain verifiable on the channel. ABAC means chaincode reads certificate attributes (here the `role` attribute) and enforces a function-level rule. Endpoint roles are also checked by the demo API, but chaincode is the authoritative enforcement point.

### Does a newly added Org3 see old data?

Org3's peer joins the channel and receives its public blocks, allowing public records and key history to be queried from the ledger. It does not thereby become a member of the `commercialTerms` collection, so it cannot read the collection's private terms. Existing private data held by collection members is not copied into Org3. Collection membership and endorsement requirements are separate concerns. The [Fabric private data documentation](https://hyperledger-fabric.readthedocs.io/en/release-2.5/private-data/private-data.html) describes collection dissemination and private data hashes.

### How does endorsement and validation work for private data?

The client sends private input as transient data with the proposal. The endorsing peers simulate the chaincode, retain permitted values in their private database, and return a public read/write set containing the private-data hash. The orderer orders the public transaction; committing peers check endorsement and read versions, then eligible peers reconcile private data. The collection defines membership and dissemination rules. This project also applies state-based endorsement (SBE) to particular keys: registration, dispatch/inspection, and settlement move the keys to policies requiring the participating organization peers for that state transition. Invalid transactions remain visible in blocks but do not update world state.

### Gateway evaluate versus submit

`evaluate` simulates a read-only proposal and returns a result without ordering or committing it. `submit` gathers endorsements, sends the endorsed transaction to the orderer, and waits for commit status. Commit validation can still fail after successful simulation and endorsement, for example when another transaction changed a read key. The API returns an evaluation transaction ID for diagnostics and a submission ID plus commit status for writes. Refer to the [Fabric Gateway Node API](https://hyperledger.github.io/fabric-gateway/main/api/node/interfaces/Contract.html).

### Preventing duplicate or concurrent payments

`SettlePayment` requires state `APPROVED`, and a successful call changes the equipment and purchase order to `PAID`. Repeated calls then fail the state check. Its read set includes the state it validated; if concurrent transactions race, Fabric's MVCC validation allows only a transaction based on the current version to update state. The IDC balance transfer and procurement status writes are invoked on the same channel transaction, so validation is atomic across both chaincodes: either both write sets commit or neither does. Cross-channel invocation would not provide that atomicity.

### What if an orderer fails?

The sample test network usually uses one orderer and is not highly available. In a Raft cluster, ordering continues while a quorum is available; a three-node cluster tolerates one unavailable node. If quorum is lost, peers can still serve committed state, but new transactions cannot be ordered until quorum returns. See Fabric's [ordering service documentation](https://hyperledger-fabric.readthedocs.io/en/release-2.5/orderer/ordering_service.html).

### How does a peer recover?

Restarting a peer with its ledger storage preserved lets it resume from its local block height and catch up with the ordering service. Peers also reconcile missing private collection data from eligible peers when policies and retention allow. Never remove ledger volumes as a recovery step unless intentionally rebuilding a disposable network. The included runner restarts one Docker peer container and verifies a public read; it does not delete storage.

### Chaincode upgrade process

Fabric lifecycle upgrades use a package, organization approvals, and a channel definition sequence. This project's extension deploys `idc-token` v1.1 at sequence 2 using the sample network's deploy script, preserving channel ledger state. All organizations required by the endorsement policy must approve the definition before it is committed. Check the current committed sequence and installed packages before adapting the script to another network. See [Fabric chaincode lifecycle](https://hyperledger-fabric.readthedocs.io/en/release-2.5/chaincode_lifecycle.html).

### Production high availability across three virtual machines

Use three independently failure-isolated VMs, with one Raft orderer per VM so the cluster retains quorum after one VM is lost. Distribute organization peers across hosts and zones according to ownership and endorsement requirements; keep CAs and signing keys appropriately isolated, and do not make a single VM the only route to any critical service. Use persistent encrypted storage, TLS, restricted network rules, monitoring and alerting, tested backups, certificate rotation, and documented peer/orderer restore procedures. Plan MSP, channel configuration, and chaincode lifecycle changes as coordinated governance operations. A production design also needs load testing, key custody, disaster recovery objectives, and capacity planning; the sample network does not provide these controls.

### Privacy limits of a public token ledger

The PDC hides the original price fields from nonmembers, but this application pays the same final price as a public IDC balance transfer. Public token balances and transfer amounts reveal that settlement amount and can expose the private `finalPrice` by correlation. Salted commitment hashes can make low-entropy prices harder to guess from their hash, but do not hide a public transfer amount. Stronger confidentiality needs a different payment design, such as confidential token balances/transfers with zero-knowledge proofs, or a private asset/payment model with a public proof that the settlement rules were satisfied. That is a separate protocol and must be designed and audited; adding a hash alone does not solve the leakage.

## Operational scripts

| Script | Purpose |
| --- | --- |
| `00-check-prereqs.sh` | Check Docker, Fabric binaries, and prerequisites. |
| `01-network-up.sh` | Start the sample network and create the configured channel. |
| `02-enroll-users.sh` | Enroll the six Org1/Org2/Org3 application identities. |
| `03-onboard-org3.sh` | Add Org3 to the channel and enroll QA/audit. |
| `03-rebuild-org3-ca.sh` | Replace a cryptogen Org3 with CA identities while preserving the rest of the network; backs up old Org3 material. |
| `04-revoke-user.sh` | Revoke an identity and submit a sample CRL update. |
| `05-install-org3-chaincodes.sh` | Install and approve both committed v1.0 definitions for Org3. |
| `06-upgrade-token-chaincode.sh` | Upgrade IDC chaincode to v1.1, sequence 2. |

`network.sh down` removes test-network containers and ledger data. Use it only when you intentionally want to discard the study network.

## References

- [Fabric private data](https://hyperledger-fabric.readthedocs.io/en/release-2.5/private-data/private-data.html)
- [Fabric chaincode lifecycle](https://hyperledger-fabric.readthedocs.io/en/release-2.5/chaincode_lifecycle.html)
- [Fabric ordering service](https://hyperledger-fabric.readthedocs.io/en/release-2.5/orderer/ordering_service.html)
- [Fabric Gateway Node API](https://hyperledger.github.io/fabric-gateway/main/api/node/interfaces/Contract.html)
