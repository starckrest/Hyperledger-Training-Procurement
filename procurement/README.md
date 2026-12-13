# Procurement chaincode

This Phase 3 chaincode manages equipment procurement and calls `idc-token` for payment. It uses the `commercialTerms` private data collection already defined in `config/collections_config.json`; only Org1 and Org2 are collection members.

## Public transactions

| Transaction | Caller | Arguments | Result |
| --- | --- | --- | --- |
| `RegisterEquipment` | Org1 `sales` | `equipmentId, name, manufacturer, serialNumber, year` | Creates public equipment in `REGISTERED`. |
| `CreatePurchaseOrder` | Org2 `procurement` | `equipmentId, purchaseOrderId` plus transient map key `commercialTerms` | Creates a public PO reference and stores pricing privately. |
| `AgreeTerms` | Org1 `sales` | `equipmentId` | Reads and validates the private agreement and its ledger hash. |
| `DispatchEquipment` | Org1 `logistics` | `equipmentId` | Moves the equipment to `DISPATCHED`. |
| `InspectEquipment` | Org3 `qa` | `equipmentId, APPROVED or REJECTED` | Records the decision only after dispatch. |
| `SettlePayment` | Org2 `finance` | `equipmentId` | On approval, transfers the private `finalPrice` from Org2 to Org1 through `idc-token`. |
| `TransferOwnership` | Org1 `sales` | `equipmentId` | Transfers public ownership to Org2 only after payment. |
| `ReadPublicEquipment` | Channel member | `equipmentId` | Reads public equipment state. |
| `ReadPurchaseOrder` | Channel member | `purchaseOrderId` | Reads the public PO reference and status. |
| `ReadPrivateAgreement` | Org1 or Org2 member | `purchaseOrderId` | Reads confidential terms. |
| `GetEquipmentHistory` | Channel member | `equipmentId` | Reads the public equipment key history. |

The transient `commercialTerms` value must be JSON with string amounts and a cryptographically random 32-byte salt, for example:

```json
{
  "originalPrice": "2500000",
  "discount": "200000",
  "finalPrice": "2300000",
  "salt": "64-hex-characters-generated-with-a-cryptographic-random-number-generator"
}
```

The example salt text above is explanatory and is not valid input; generate 64 hexadecimal characters for an actual proposal. Price amounts are whole IDC units (`1 IDC = INR 1`). Explicit prices are stored only in the private collection and are omitted from procurement public records, the outer procurement transaction arguments, return values, and chaincode events. Org1 and Org2 peers can read the private terms; Org3 and other non-members cannot.

**Privacy limit:** `SettlePayment` must pass the exact private `finalPrice` to the token chaincode, and IDC account balances are public channel state. The public balance change therefore reveals the settled amount by comparing balances before and after payment. This token design cannot provide strict ledger-wide price confidentiality while retaining public per-organization balances. A privacy-preserving token or settlement design is needed if even that inference must be prevented; Phase 5 will explain the tradeoff and alternatives.

## Lifecycle and endorsement

The equipment and PO move through `REGISTERED` → `PO_CREATED` → `TERMS_AGREED` → `DISPATCHED` → `APPROVED` or `REJECTED` → `PAID` → `TRANSFERRED`. Rejection prevents payment; payment and ownership transfer cannot be repeated.

The chaincode adds key-level endorsement rules to the public equipment and PO keys: Org1+Org2 for procurement and payment, Org1+Org2+Org3 after dispatch so QA inspection requires all three peers, then Org1+Org2 after inspection. The private agreement key has an Org1+Org2 key-level rule as well. Org3 must have joined the channel before `InspectEquipment` is invoked.

The chaincode emits `EquipmentRegistered`, `InspectionCompleted`, `PaymentSettled`, and `OwnershipTransferred`, plus non-sensitive workflow events. Events contain public identifiers and statuses only. Applications consuming events should still check the transaction validation code before treating an event as committed.
