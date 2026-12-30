import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import {
  OutboxStore,
  OutboxWorker,
  SolanaTxOutboxModule,
  SolanaTxOutboxService,
  type LatestBlockhash,
  type SignatureStatus,
  type SignedTransfer,
  type SolanaOutboxRpc,
  type TransactionSigner,
  type TransferIntent,
} from '../src/index';

const databaseUrl =
  process.env.DATABASE_URL ?? 'postgres://postgres@/solana_tx_outbox?host=/tmp&port=5440';

class MockRpc implements SolanaOutboxRpc {
  height = 100n;
  lastValid = 250n;
  blockhash = 'MockBlockhash111111111111111111111111111111';
  statuses = new Map<string, SignatureStatus | null>();
  sent: string[] = [];
  sendError: Error | null = null;

  async getLatestBlockhash(): Promise<LatestBlockhash> {
    return { blockhash: this.blockhash, lastValidBlockHeight: this.lastValid };
  }

  async getBlockHeight(): Promise<bigint> {
    return this.height;
  }

  async sendTransaction(signedTxBase64: string): Promise<string> {
    this.sent.push(signedTxBase64);
    if (this.sendError) {
      throw this.sendError;
    }
    return 'sent';
  }

  async getSignatureStatus(signature: string): Promise<SignatureStatus | null> {
    if (!this.statuses.has(signature)) {
      return null;
    }
    return this.statuses.get(signature) ?? null;
  }
}

class MockSigner implements TransactionSigner {
  calls = 0;

  async signTransfer(intent: TransferIntent, lifetime: LatestBlockhash): Promise<SignedTransfer> {
    this.calls += 1;
    return {
      signature: `sig-${intent.idempotencyKey}-${this.calls}`,
      signedTxBase64: `tx-${intent.idempotencyKey}-${this.calls}`,
      recentBlockhash: lifetime.blockhash,
      lastValidBlockHeight: lifetime.lastValidBlockHeight,
    };
  }
}

const intent = (key: string): TransferIntent => ({
  idempotencyKey: key,
  destination: 'Dest111111111111111111111111111111111111111',
  lamports: 1_000_000n,
});

describe('solana-tx-outbox', () => {
  let pool: Pool;
  let store: OutboxStore;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    store = new OutboxStore(pool);
    await store.migrate();
  });

  beforeEach(async () => {
    await pool.query('TRUNCATE solana_tx_outbox RESTART IDENTITY');
  });

  afterAll(async () => {
    await pool.end();
  });

  it('stores one row per idempotency key', async () => {
    const first = await store.enqueue(intent('pay-1'));
    const second = await store.enqueue(intent('pay-1'));
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.record.id).toBe(first.record.id);
    expect(await store.countByKey('pay-1')).toBe(1);
  });

  it('signs once, stores the signed transaction before send, then confirms', async () => {
    const rpc = new MockRpc();
    const signer = new MockSigner();
    const worker = new OutboxWorker(store, rpc, signer);
    await store.enqueue(intent('pay-2'));

    const signedSeen: string[] = [];
    const crashing = new OutboxWorker(store, rpc, signer, {
      afterSignedBeforeSend: (record) => {
        signedSeen.push(record.signature ?? '');
        expect(record.status).toBe('signed');
        expect(record.signedTxBase64).toBe('tx-pay-2-1');
        expect(rpc.sent).toHaveLength(0);
        throw new Error('simulated crash after sign before send');
      },
    });

    await expect(crashing.processKey('pay-2')).rejects.toThrow('simulated crash');
    const stored = await store.getByKey('pay-2');
    expect(stored?.status).toBe('signed');
    expect(stored?.signature).toBe('sig-pay-2-1');
    expect(rpc.sent).toHaveLength(0);

    const resumed = await worker.processKey('pay-2');
    expect(signer.calls).toBe(1);
    expect(resumed.record.signature).toBe('sig-pay-2-1');
    expect(rpc.sent).toEqual(['tx-pay-2-1']);
    expect(resumed.action).toBe('sent');

    rpc.statuses.set('sig-pay-2-1', { confirmationStatus: 'confirmed', err: null });
    const confirmed = await worker.processKey('pay-2');
    expect(confirmed.action).toBe('confirmed');
    expect(confirmed.record.status).toBe('confirmed');
    expect(signer.calls).toBe(1);
    expect(signedSeen).toEqual(['sig-pay-2-1']);
  });

  it('rebroadcasts the same signed transaction until confirmation', async () => {
    const rpc = new MockRpc();
    const signer = new MockSigner();
    const worker = new OutboxWorker(store, rpc, signer);
    await store.enqueue(intent('pay-3'));

    await worker.processKey('pay-3');
    const again = await worker.processKey('pay-3');
    expect(again.action).toBe('rebroadcast');
    expect(rpc.sent).toEqual(['tx-pay-3-1', 'tx-pay-3-1']);
    expect(signer.calls).toBe(1);
  });

  it('marks expired only after the last valid block height, and rebuilds only then', async () => {
    const rpc = new MockRpc();
    const signer = new MockSigner();
    const worker = new OutboxWorker(store, rpc, signer);
    const service = new SolanaTxOutboxService(store, worker);
    await store.enqueue(intent('pay-4'));
    await worker.processKey('pay-4');

    await expect(service.rebuildExpired('pay-4')).rejects.toThrow('only safe after');

    rpc.height = 251n;
    const expired = await worker.processKey('pay-4');
    expect(expired.action).toBe('expired');
    expect(expired.record.status).toBe('expired');
    expect(rpc.sent).toHaveLength(1);

    const rebuilt = await service.rebuildExpired('pay-4');
    expect(rebuilt.status).toBe('queued');
    expect(rebuilt.signature).toBeNull();

    const next = await worker.processKey('pay-4');
    expect(signer.calls).toBe(2);
    expect(next.record.signature).toBe('sig-pay-4-2');
    expect(await store.countByKey('pay-4')).toBe(1);
  });

  it('does not send a second payment when the same idempotency key is enqueued again', async () => {
    const rpc = new MockRpc();
    const signer = new MockSigner();
    const worker = new OutboxWorker(store, rpc, signer);
    await store.enqueue(intent('pay-5'));
    await worker.processKey('pay-5');
    rpc.statuses.set('sig-pay-5-1', { confirmationStatus: 'finalized', err: null });
    await worker.processKey('pay-5');

    const again = await store.enqueue(intent('pay-5'));
    expect(again.created).toBe(false);
    const processed = await worker.processKey('pay-5');
    expect(processed.action).toBe('noop');
    expect(processed.record.signature).toBe('sig-pay-5-1');
    expect(signer.calls).toBe(1);
    expect(rpc.sent).toEqual(['tx-pay-5-1']);
    expect(await store.countByKey('pay-5')).toBe(1);
  });

  it('keeps the stored signature when send fails, and retries the same bytes', async () => {
    const rpc = new MockRpc();
    rpc.sendError = new Error('rpc unavailable');
    const signer = new MockSigner();
    const worker = new OutboxWorker(store, rpc, signer);
    await store.enqueue(intent('pay-6'));

    const failedSend = await worker.processKey('pay-6');
    expect(failedSend.record.signature).toBe('sig-pay-6-1');
    expect(failedSend.record.lastError).toBe('rpc unavailable');

    rpc.sendError = null;
    const retry = await worker.processKey('pay-6');
    expect(retry.record.signature).toBe('sig-pay-6-1');
    expect(rpc.sent).toEqual(['tx-pay-6-1', 'tx-pay-6-1']);
    expect(signer.calls).toBe(1);
  });

  it('registers the NestJS module with forRoot and forRootAsync', async () => {
    const rpc = new MockRpc();
    const signer = new MockSigner();
    const feePayer = {} as never;

    const root = await Test.createTestingModule({
      imports: [
        SolanaTxOutboxModule.forRoot({
          databaseUrl,
          rpcUrl: 'https://api.devnet.solana.com',
          feePayer,
          rpc,
          signer,
        }),
      ],
    }).compile();
    const service = root.get(SolanaTxOutboxService);
    await service.migrate();
    const enqueued = await service.enqueueTransfer(intent('nest-1'));
    expect(enqueued.created).toBe(true);
    await root.close();

    const asyncRoot = await Test.createTestingModule({
      imports: [
        SolanaTxOutboxModule.forRootAsync({
          useFactory: () => ({
            databaseUrl,
            rpcUrl: 'https://api.devnet.solana.com',
            feePayer,
            rpc,
            signer,
          }),
        }),
      ],
    }).compile();
    const asyncService = asyncRoot.get(SolanaTxOutboxService);
    const again = await asyncService.enqueueTransfer(intent('nest-1'));
    expect(again.created).toBe(false);
    await asyncRoot.close();
  });
});
