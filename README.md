# solana-tx-outbox

NestJS module for idempotent Solana transfers. The app stores a transfer intent in PostgreSQL with an idempotency key. A worker builds and signs the transaction once, stores the signature and the serialized transaction before sending, then rebroadcasts that same signed transaction until it confirms or the blockhash expires.

> Prototype for a Solana Foundation grant application. MIT licensed.

## What it does

- **NestJS module**: `SolanaTxOutboxModule.forRoot(...)` and `SolanaTxOutboxModule.forRootAsync(...)`.
- **Idempotent outbox**: `enqueueTransfer` inserts one row per idempotency key. A second enqueue with the same key returns the existing row and does not create a second payment.
- **Sign once, store before send**: the worker writes the signature, serialized transaction, recent blockhash, and last valid block height while the row is still unsent.
- **Same transaction on retry**: if the transaction is not confirmed yet, the worker rebroadcasts the stored signed bytes. It does not sign a new transaction.
- **Blockhash expiry**: when the current block height passes `lastValidBlockHeight` and the signature is still missing, the row is marked `expired`. Only then is a rebuild allowed, because the old transaction can no longer land.
- **Restart recovery**: after a crash, the worker resumes from the stored status. A row that was signed but not sent is sent with the stored signature.
- **@solana/kit**: builds, signs, sends, and checks confirmation with the official Solana JavaScript SDK.

## Statuses

`queued` -> `signed` -> `sent` -> `confirmed`

If the blockhash expires before confirmation, `signed` or `sent` becomes `expired`. A failed on-chain transaction becomes `failed`.

## Requirements

- Node.js `>=22.19.5`
- PostgreSQL 15+

## Quick start

```ts
import { Module } from '@nestjs/common';
import { SolanaTxOutboxModule } from 'solana-tx-outbox';

@Module({
  imports: [
    SolanaTxOutboxModule.forRoot({
      databaseUrl: process.env.DATABASE_URL!,
      rpcUrl: 'https://api.devnet.solana.com',
      feePayer,
    }),
  ],
})
export class AppModule {}
```

```ts
await outbox.migrate();
await outbox.enqueueTransfer({
  idempotencyKey: 'order-1001',
  destination: recipientAddress,
  lamports: 1_000_000n,
});
await outbox.processKey('order-1001');
```

## Docker Compose

```bash
docker compose up --build
```

Compose starts PostgreSQL 17 and the transfer demo. The demo expects a keypair at `.devnet-keypair.json`. That file is gitignored.

## Live run

See [docs/live-run.md](docs/live-run.md) for a devnet run with two confirmed transfers, recovery from a simulated crash, and a duplicate-free re-enqueue.

## Development

```bash
npm ci
npm run lint
npm run build
npm test
```

Unit tests use a mocked RPC and a local PostgreSQL database.

## License

MIT. Copyright (c) 2026 Viktor Lytvynenko.
