# REST API (Phase 4)

This Express service selects one of the CA-enrolled Fabric identities using `X-User-Id` and `X-Org`, then connects to the corresponding local peer with the Fabric Gateway client. It loads the certificate and private key from the local file-system wallet at `.local/wallets/`, populated by `scripts/02-enroll-users.sh` or `scripts/07-import-wallet-identities.sh`. The wallet files contain signing keys, are created with owner-only permissions, and must remain excluded from Git. Queries use Gateway proposal evaluation; state changes are endorsed, submitted, and awaited through commit status. Responses include transaction IDs and commit metadata where available. Purchase-order pricing is sent as Gateway transient data and is never written to application logs.

## Run locally

Prerequisites: Node.js 22 or later, Docker Desktop and the Fabric network running, the Phase 1 user enrollment completed, and both `procurement` and `idc-token` chaincodes deployed and initialized as described in the later project setup instructions.

If users were enrolled before wallet support was added, import them before starting the API:

```sh
cd "/Users/sohaansari/Desktop/Hyperledger Assignment"
./scripts/07-import-wallet-identities.sh all
```

```sh
cd "/Users/sohaansari/Desktop/Hyperledger Assignment/api"
cp .env.example .env
npm install
npm start
```

If `fabric-samples` is not in `~/Desktop/HyperledgerTraining/fabric-samples`, edit `FABRIC_SAMPLES_DIR` in `api/.env`. The API binds to `127.0.0.1:3000` by default. Health check: `http://127.0.0.1:3000/api/healthz`.

Import `postman_collection.json` into Postman. Requests use `X-User-Id` and `X-Org`; the exact headers for each role are included in the collection. The workflow requires `sales/org1`, `procurement/org2`, `sales/org1`, `logistics/org1`, `qa/org3`, `finance/org2`, then `sales/org1`. Org3 must be onboarded before inspection.

## Routes

| Method and path | Fabric transaction | Required identity |
| --- | --- | --- |
| `POST /api/equipment` | `RegisterEquipment` | Org1 `sales` |
| `POST /api/purchase-orders` | `CreatePurchaseOrder` with transient `commercialTerms` | Org2 `procurement` |
| `POST /api/equipment/:id/agree-terms` | `AgreeTerms` | Org1 `sales` |
| `POST /api/equipment/:id/dispatch` | `DispatchEquipment` | Org1 `logistics` |
| `POST /api/equipment/:id/inspection` | `InspectEquipment` | Org3 `qa` |
| `POST /api/equipment/:id/settlement` | `SettlePayment` | Org2 `finance` |
| `POST /api/equipment/:id/transfer-ownership` | `TransferOwnership` | Org1 `sales` |
| `GET /api/equipment/:id` | `ReadPublicEquipment` | Any enrolled identity |
| `GET /api/equipment/:id/history` | `GetEquipmentHistory` | Any enrolled identity |
| `GET /api/purchase-orders/:id` | `ReadPurchaseOrder` | Any enrolled identity |
| `GET /api/purchase-orders/:id/private` | `ReadPrivateAgreement` | Org1 or Org2 |
| `GET /api/token/balances/:mspId` | `BalanceOf` | Any enrolled identity |
| `GET /api/token/total-supply` | `TotalSupply` | Any enrolled identity |
| `POST /api/token/initialize` | `Initialize` | Org2 `finance` |
| `POST /api/token/mint` | `Mint` | Org2 `finance` |
| `POST /api/token/transfer` | `Transfer` | Org2 `finance` |
| `POST /api/token/approve` | `Approve` | Org2 `finance` |
| `GET /api/token/allowance` | `Allowance` | Any enrolled identity |
| `POST /api/token/transfer-from` | `TransferFrom` | Org2 `finance` |
| `POST /api/token/burn` | `Burn` | Org2 `finance` |
| `GET /api/events` | Procurement chaincode event stream (SSE) | Any enrolled identity |

The purchase-order request accepts `equipmentId`, `purchaseOrderId`, `originalPrice`, `discount`, and `finalPrice`. Prices must be integer strings and satisfy `originalPrice - discount = finalPrice`. The API creates the random salt, combines it with the private price fields, and sends the result in the `commercialTerms` transient map. The JSON API response does not echo those values.

The event listener starts with the API when `EVENTS_ENABLED=true`. It listens through the Org1 sales identity, emits the public event payloads to standard output and to `/api/events`, and checkpoints its progress under the ignored project `.local` directory so it can resume after a connection interruption.

## Local demonstration security

The wallet stores each identity's certificate and signing key locally; the API selects a wallet entry by label. Wallet storage is key custody, not user authentication. The `X-User-Id` and `X-Org` header selector is for local coursework only: a caller able to reach the service can select any of the six identities whose keys are available to this process. The server binds to loopback by default and does not expose a password or JWT login flow. Do not bind it to a network interface or use it for real accounts. A deployed service needs authenticated user-to-identity authorization, TLS, protected key custody (preferably an HSM or managed signing service), and a policy for audit logging that never records transient pricing.

Fabric transaction errors are returned as JSON `{ "ok": false, "error": "...", "transactionId": "...", "validationCode": 0 }` when those details are available; successful calls return `{ "ok": true, "result": ... }`. No request body logging middleware is enabled. Run the real-ledger acceptance runner only on a fresh disposable study network: `npm run acceptance`.
