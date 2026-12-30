# Live Run Report

Recorded on **2026-12-30 at 10:33:09 MT (UTC-6)** in Calgary, Canada.

## Environment

- Node.js: `v24.24.0`
- @solana/kit: `8.7.0`
- @solana-program/system: `0.16.0`
- PostgreSQL: 17, local instance on port 5440, database `solana_tx_outbox`
- RPC: `https://api.devnet.solana.com`
- Docker was not installed on this machine, so PostgreSQL ran as a local cluster instead of Docker Compose. The Dockerfile and docker-compose.yml are included.

## Throwaway keypair

A throwaway devnet keypair was generated on this machine and stored in `.devnet-keypair.json`. The file is gitignored and was not committed.

- Payer address: `7RucBWyDCLBSD8esnwyoFvuLsaQAGa4kibFwFGpQKyiS`
- Balance at the live run: `0` lamports

## Funding attempts

The public devnet RPC faucet is closed.

```text
live run start 2026-12-30, 10:33:09 MT
payer 7RucBWyDCLBSD8esnwyoFvuLsaQAGa4kibFwFGpQKyiS balance lamports 0
airdrop 1000000000 failed: HTTP error (410): Gone
airdrop 100000000 failed: HTTP error (410): Gone
funding failed: payer balance is still 0
```

The RPC error body was:

```json
{"jsonrpc":"2.0","error":{"code": 410,"message":"The RPC faucet is closed on this cluster. Request test SOL at https://faucet.solana.com"}, "id": 1 }
```

Other attempts:

- `https://faucet.solana.com/api/request`: HTTP 400, `GitHub authentication is required. Please sign in with GitHub to use the faucet.` The page also uses a Cloudflare captcha.
- `https://devnet.helius-rpc.com`: HTTP 401, API key required.
- `https://rpc.ankr.com/solana_devnet`: API key required.
- `https://solana-devnet.g.alchemy.com/v2/demo`: HTTP 429.
- `https://solana-devnet.drpc.org`: devnet is not on the free plan.
- `https://solfaucet.com` calls the same public devnet RPC, so it hits the closed faucet.
- `https://devnetfaucet.org` requires GitHub sign-in.
- `https://pinestake.com/faucet` uses a captcha.
- `https://faucet.quicknode.com/solana/devnet` asks to connect a browser wallet.

No devnet SOL was received. The three on-chain scenarios were not executed:

1. One confirmed transfer with a real signature and explorer link.
2. Simulated crash after sign-before-send, restart, and confirmation with the same signature.
3. Re-enqueue with the same idempotency key, with no second transaction.

Those cases are covered by unit tests with a mocked RPC and real PostgreSQL. They are not a substitute for a devnet run.

## Unit tests

```text
Test Files  1 passed (1)
Tests  7 passed (7)
```

The tests check:

- one row per idempotency key
- signature and serialized transaction stored before send
- crash after sign, then resume with the same signature
- rebroadcast of the same signed bytes
- expiry only after `lastValidBlockHeight`, and rebuild only after `expired`
- re-enqueue of a confirmed key does not sign or send again
- send failure keeps the stored signature
- NestJS `forRoot` and `forRootAsync`

## How to rerun after funding

Send devnet SOL to `7RucBWyDCLBSD8esnwyoFvuLsaQAGa4kibFwFGpQKyiS`, then:

```bash
npm run build
npm --prefix examples/transfer-demo run build
node examples/transfer-demo/dist/live-demo.js
```
