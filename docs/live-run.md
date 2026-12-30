# Live Run Report

Recorded on **2026-12-30 from 10:37:36 to 10:37:43 MT (UTC-6)** in Calgary, Canada.

## Environment

- Node.js: `v24.24.0`
- @solana/kit: `8.7.0`
- @solana-program/system: `0.16.0`
- PostgreSQL: 17, local instance on port 5440, database `solana_tx_outbox`
- RPC: `https://api.devnet.solana.com`
- Docker was not installed on this machine, so PostgreSQL ran as a local cluster instead of Docker Compose. The Dockerfile and docker-compose.yml are included.

## Accounts and funding

- Payer: `7RucBWyDCLBSD8esnwyoFvuLsaQAGa4kibFwFGpQKyiS`
- Recipient (second throwaway address): `GXihw7pZ11cwAkv42RfhLKTzFoTByJgoptm1tcpyuZa3`

The payer keypair was generated on this machine and stored in `.devnet-keypair.json`. The file is gitignored and was not committed.

The public RPC airdrop on `https://api.devnet.solana.com` returned HTTP 410 because that faucet is closed. The payer was then funded manually with 5 SOL via https://faucet.solana.com at 10:36:42 MT: [4yWf9neMbknnSV5P1Jf7Byjkg9RBJFVyqArRAziwyEFarX1488CFLEmXjd5zoD4oL3u99Cq2HKWqHM3WwwmoeLtm](https://explorer.solana.com/tx/4yWf9neMbknnSV5P1Jf7Byjkg9RBJFVyqArRAziwyEFarX1488CFLEmXjd5zoD4oL3u99Cq2HKWqHM3WwwmoeLtm?cluster=devnet).

## 1. One transfer

- Idempotency key: `live-transfer-1`
- Amount: 1,000,000 lamports (0.001 SOL)
- Confirmed at 10:37:39 MT. A later check showed `finalized`, with no error.
- Signature: `4urgM9rGX5f644t4FRbPwzL2tJytWMFNPXhHEK1CiioJZZTWBqgpmChWwSRCf5BZ3476n7YDJpNKv7ob7ELa2VHg`
- Explorer: https://explorer.solana.com/tx/4urgM9rGX5f644t4FRbPwzL2tJytWMFNPXhHEK1CiioJZZTWBqgpmChWwSRCf5BZ3476n7YDJpNKv7ob7ELa2VHg?cluster=devnet
- Fee: 5,000 lamports (0.000005 SOL)
- Send attempts: 1

## 2. Crash after signing and storing, before sending

- Idempotency key: `live-crash-1`
- Amount: 1,000,000 lamports (0.001 SOL)
- At 10:37:39 MT the worker threw a simulated crash after storing the signature and the serialized transaction. The row was `signed` and had not been sent. This was a simulated crash inside the same process; a new worker instance then read the stored row.
- The new worker sent the stored signed transaction and confirmed it at 10:37:42 MT with the same signature.
- Signature before and after restart: `4CcQRqp2jsc5jfRB464TtLREEPZtEfEKUcPq3s4qn9Ro62QU67uiVQY12fZeM9RP1hEksb1sDYSwfxjKjuq7FKNt`
- Explorer: https://explorer.solana.com/tx/4CcQRqp2jsc5jfRB464TtLREEPZtEfEKUcPq3s4qn9Ro62QU67uiVQY12fZeM9RP1hEksb1sDYSwfxjKjuq7FKNt?cluster=devnet
- Fee: 5,000 lamports (0.000005 SOL)
- Send attempts: 1
- A later check showed `finalized`, with no error.

## 3. Re-enqueue with the same idempotency key

- `live-transfer-1` was enqueued again. Result: `created false`, existing status `confirmed`, same signature `4urgM9rGX5f644t4FRbPwzL2tJytWMFNPXhHEK1CiioJZZTWBqgpmChWwSRCf5BZ3476n7YDJpNKv7ob7ELa2VHg`.
- Processing the key again returned `noop`.
- PostgreSQL still had 1 row for `live-transfer-1`, and 2 rows in total.
- Recipient `getSignaturesForAddress` returned the same 2 signatures before and after the re-enqueue.
- A later check of the payer returned 3 signatures: the initial faucet funding and the 2 transfers above.

## Balances and fees

| Point | Payer (lamports) | Recipient (lamports) |
| --- | --- | --- |
| Start | 5,000,000,000 (5 SOL) | 0 |
| After transfer 1 | 4,998,995,000 (4.998995 SOL) | 1,000,000 (0.001 SOL) |
| After transfer 2 | 4,997,990,000 (4.99799 SOL) | 2,000,000 (0.002 SOL) |
| After re-enqueue | 4,997,990,000 (4.99799 SOL) | 2,000,000 (0.002 SOL) |

Total spent: 2,010,000 lamports (0.00201 SOL), of which 2,000,000 lamports were transferred and 10,000 lamports were fees.

## Unit tests

```text
Test Files  1 passed (1)
Tests  7 passed (7)
```

The tests use a mocked RPC and a real PostgreSQL database. They cover idempotency, storing the signed transaction before send, crash recovery, rebroadcasting the same bytes, blockhash expiry, safe rebuild, send failures, and the NestJS `forRoot` and `forRootAsync` registration.

## Run log

```text
live run start 2026-12-30, 10:37:36 MT
payer 7RucBWyDCLBSD8esnwyoFvuLsaQAGa4kibFwFGpQKyiS balance lamports 5000000000
recipient GXihw7pZ11cwAkv42RfhLKTzFoTByJgoptm1tcpyuZa3
recipient balance before 0

scenario 1: one transfer
enqueued true queued
2026-12-30, 10:37:38 MT live-transfer-1 sent sent 4urgM9rGX5f644t4FRbPwzL2tJytWMFNPXhHEK1CiioJZZTWBqgpmChWwSRCf5BZ3476n7YDJpNKv7ob7ELa2VHg attempts 1
2026-12-30, 10:37:39 MT live-transfer-1 confirmed confirmed 4urgM9rGX5f644t4FRbPwzL2tJytWMFNPXhHEK1CiioJZZTWBqgpmChWwSRCf5BZ3476n7YDJpNKv7ob7ELa2VHg attempts 1
scenario 1 result confirmed 4urgM9rGX5f644t4FRbPwzL2tJytWMFNPXhHEK1CiioJZZTWBqgpmChWwSRCf5BZ3476n7YDJpNKv7ob7ELa2VHg
explorer https://explorer.solana.com/tx/4urgM9rGX5f644t4FRbPwzL2tJytWMFNPXhHEK1CiioJZZTWBqgpmChWwSRCf5BZ3476n7YDJpNKv7ob7ELa2VHg?cluster=devnet

scenario 2: crash after sign, before send
2026-12-30, 10:37:39 MT simulated crash after sign before send signed 4CcQRqp2jsc5jfRB464TtLREEPZtEfEKUcPq3s4qn9Ro62QU67uiVQY12fZeM9RP1hEksb1sDYSwfxjKjuq7FKNt
crash: simulated crash after sign before send
stored after crash signed 4CcQRqp2jsc5jfRB464TtLREEPZtEfEKUcPq3s4qn9Ro62QU67uiVQY12fZeM9RP1hEksb1sDYSwfxjKjuq7FKNt signed bytes true
restart: new worker resumes from stored state
2026-12-30, 10:37:40 MT live-crash-1 sent sent 4CcQRqp2jsc5jfRB464TtLREEPZtEfEKUcPq3s4qn9Ro62QU67uiVQY12fZeM9RP1hEksb1sDYSwfxjKjuq7FKNt attempts 1
2026-12-30, 10:37:42 MT live-crash-1 confirmed confirmed 4CcQRqp2jsc5jfRB464TtLREEPZtEfEKUcPq3s4qn9Ro62QU67uiVQY12fZeM9RP1hEksb1sDYSwfxjKjuq7FKNt attempts 1
scenario 2 result confirmed 4CcQRqp2jsc5jfRB464TtLREEPZtEfEKUcPq3s4qn9Ro62QU67uiVQY12fZeM9RP1hEksb1sDYSwfxjKjuq7FKNt
same signature as stored before send true
explorer https://explorer.solana.com/tx/4CcQRqp2jsc5jfRB464TtLREEPZtEfEKUcPq3s4qn9Ro62QU67uiVQY12fZeM9RP1hEksb1sDYSwfxjKjuq7FKNt?cluster=devnet

scenario 3: re-enqueue same idempotency key
re-enqueue created false status confirmed signature 4urgM9rGX5f644t4FRbPwzL2tJytWMFNPXhHEK1CiioJZZTWBqgpmChWwSRCf5BZ3476n7YDJpNKv7ob7ELa2VHg
process after re-enqueue noop confirmed 4urgM9rGX5f644t4FRbPwzL2tJytWMFNPXhHEK1CiioJZZTWBqgpmChWwSRCf5BZ3476n7YDJpNKv7ob7ELa2VHg
rows for key 1
recipient balance before replay 2000000 after 2000000
recipient signatures before 4CcQRqp2jsc5jfRB464TtLREEPZtEfEKUcPq3s4qn9Ro62QU67uiVQY12fZeM9RP1hEksb1sDYSwfxjKjuq7FKNt,4urgM9rGX5f644t4FRbPwzL2tJytWMFNPXhHEK1CiioJZZTWBqgpmChWwSRCf5BZ3476n7YDJpNKv7ob7ELa2VHg
recipient signatures after 4CcQRqp2jsc5jfRB464TtLREEPZtEfEKUcPq3s4qn9Ro62QU67uiVQY12fZeM9RP1hEksb1sDYSwfxjKjuq7FKNt,4urgM9rGX5f644t4FRbPwzL2tJytWMFNPXhHEK1CiioJZZTWBqgpmChWwSRCf5BZ3476n7YDJpNKv7ob7ELa2VHg
payer balance end 4997990000
live run end 2026-12-30, 10:37:43 MT
```

## Rerun

```bash
npm run build
npm --prefix examples/transfer-demo run build
node examples/transfer-demo/dist/live-demo.js
```

The demo truncates its `solana_tx_outbox` table at start. Run it only against a disposable demo database.
