# IndustrialCoin (`idc-token`)

This is the Phase 2 JavaScript chaincode for IndustrialCoin, an integer-denominated token where `1 IDC = INR 1`. It uses the Fabric Contract API and Fabric ledger state. Balances and amounts are stored as decimal strings and parsed with `BigInt`, so arithmetic does not use floating-point numbers.

## Ledger setup

Call `Initialize` once using an identity whose enrollment certificate has `role=finance` at `Org2MSP`, or `role=central`. It records a fixed initial supply of 3,000,000 IDC, allocates the full initial balance to `Org2MSP`, and creates a zero balance for `Org1MSP`. Calling it again is rejected. `Initialize` is an ordinary contract transaction; it is not run automatically by chaincode installation.

## Transactions

| Function | Arguments | Access and behavior |
| --- | --- | --- |
| `Initialize` | none | Finance/central only; one-time initial balances and supply. |
| `Mint` | `recipientMspId`, `amount` | Finance/central only; increases recipient balance and total supply. |
| `BalanceOf` | `accountMspId` | Reads the public balance for an MSP account. |
| `Transfer` | `recipientMspId`, `amount` | Finance/central only; moves IDC from the caller's MSP account. |
| `Approve` | `spenderIdentity`, `amount` | Finance/central only; sets the caller MSP's allowance for a Fabric client identity. |
| `Allowance` | `ownerMspId`, `spenderIdentity` | Reads an allowance. |
| `TransferFrom` | `ownerMspId`, `recipientMspId`, `amount` | Finance/central only; checks and reduces the caller identity's allowance, then moves IDC. |
| `Burn` | `amount` | Finance/central only; destroys IDC from the caller's MSP account and reduces supply. |
| `TotalSupply` | none | Reads the current total supply. |

All amounts must be non-negative whole-number strings. Operations that move or create tokens reject zero, malformed, negative, fractional, or excessively large values. The contract rejects insufficient balances and allowances. The token balance is public channel state; it must not be used as a container for confidential commercial prices.

Only the Org2 finance role or a CA-authorized `central` role can change token balances. This is a treasury-account model: balances belong to MSP identifiers, and the finance role operates the organization account. The procurement chaincode in Phase 3 will invoke the token chaincode for an approved settlement and will prevent repeat payment through its equipment lifecycle state.
