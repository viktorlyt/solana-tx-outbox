import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  address,
  createKeyPairSignerFromBytes,
  createSolanaRpc,
  devnet,
  generateKeyPairSigner,
  lamports,
} from '@solana/kit';
import { Pool } from 'pg';
import {
  OutboxStore,
  OutboxWorker,
  createKitRpc,
  createKitSigner,
  type OutboxRecord,
} from 'solana-tx-outbox';

const rpcUrl = process.env.SOLANA_RPC_URL ?? 'https://api.devnet.solana.com';
const databaseUrl =
  process.env.DATABASE_URL ?? 'postgres://postgres@/solana_tx_outbox?host=/tmp&port=5440';
const keypairPath = resolve(process.env.KEYPAIR_PATH ?? '.devnet-keypair.json');

function mtNow(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Edmonton',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date()) + ' MT';
}

function explorer(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

async function loadPayer() {
  const bytes = Uint8Array.from(JSON.parse(readFileSync(keypairPath, 'utf8')) as number[]);
  return createKeyPairSignerFromBytes(bytes);
}

async function balanceOf(rpc: ReturnType<typeof createSolanaRpc>, addr: string): Promise<bigint> {
  const result = await rpc.getBalance(address(addr), { commitment: 'confirmed' }).send();
  return result.value;
}

async function signaturesFor(rpc: ReturnType<typeof createSolanaRpc>, addr: string): Promise<string[]> {
  const rows = await rpc
    .getSignaturesForAddress(address(addr), { limit: 20 })
    .send();
  return rows.map((row) => row.signature);
}

async function waitUntilDone(
  worker: OutboxWorker,
  store: OutboxStore,
  key: string,
  timeoutMs = 90_000,
): Promise<OutboxRecord> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const result = await worker.processKey(key);
    const record = result.record;
    console.log(mtNow(), key, result.action, record.status, record.signature ?? '', 'attempts', record.sendAttempts);
    if (record.status === 'confirmed' || record.status === 'expired' || record.status === 'failed') {
      return record;
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 1500));
  }
  const last = await store.getByKey(key);
  if (!last) {
    throw new Error(`Missing row ${key}`);
  }
  return last;
}

async function main(): Promise<void> {
  console.log('live run start', mtNow());
  const payer = await loadPayer();
  const chain = createSolanaRpc(devnet(rpcUrl));
  const payerBalance = await balanceOf(chain, payer.address);
  console.log('payer', payer.address, 'balance lamports', payerBalance.toString());

  if (payerBalance === 0n) {
    const attempts: string[] = [];
    for (const amount of [1_000_000_000n, 100_000_000n]) {
      try {
        const sig = await chain.requestAirdrop(payer.address, lamports(amount)).send();
        attempts.push(`airdrop ${amount.toString()} ok ${sig}`);
        break;
      } catch (error) {
        attempts.push(`airdrop ${amount.toString()} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    console.log(attempts.join('\n'));
    const after = await balanceOf(chain, payer.address);
    if (after === 0n) {
      console.log('funding failed: payer balance is still 0');
      process.exitCode = 2;
      return;
    }
  }

  const recipient = await generateKeyPairSigner();
  console.log('recipient', recipient.address);

  const pool = new Pool({ connectionString: databaseUrl });
  const store = new OutboxStore(pool);
  await store.migrate();
  await pool.query('TRUNCATE solana_tx_outbox RESTART IDENTITY');

  const rpc = createKitRpc(rpcUrl);
  const signer = createKitSigner(payer);
  const worker = new OutboxWorker(store, rpc, signer);

  const recipientBefore = await balanceOf(chain, recipient.address);
  console.log('recipient balance before', recipientBefore.toString());

  console.log('\nscenario 1: one transfer');
  const key1 = 'live-transfer-1';
  const first = await store.enqueue({
    idempotencyKey: key1,
    destination: recipient.address,
    lamports: 1_000_000n,
  });
  console.log('enqueued', first.created, first.record.status);
  const confirmed1 = await waitUntilDone(worker, store, key1);
  console.log('scenario 1 result', confirmed1.status, confirmed1.signature);
  if (confirmed1.signature) {
    console.log('explorer', explorer(confirmed1.signature));
  }

  console.log('\nscenario 2: crash after sign, before send');
  const key2 = 'live-crash-1';
  await store.enqueue({
    idempotencyKey: key2,
    destination: recipient.address,
    lamports: 1_000_000n,
  });
  const crashing = new OutboxWorker(store, rpc, signer, {
    afterSignedBeforeSend: (record) => {
      console.log(mtNow(), 'simulated crash after sign before send', record.status, record.signature);
      throw new Error('simulated crash after sign before send');
    },
  });
  try {
    await crashing.processKey(key2);
  } catch (error) {
    console.log('crash:', error instanceof Error ? error.message : String(error));
  }
  const afterCrash = await store.getByKey(key2);
  console.log('stored after crash', afterCrash?.status, afterCrash?.signature, 'signed bytes', Boolean(afterCrash?.signedTxBase64));

  console.log('restart: new worker resumes from stored state');
  const restarted = new OutboxWorker(store, rpc, createKitSigner(payer));
  const confirmed2 = await waitUntilDone(restarted, store, key2);
  console.log('scenario 2 result', confirmed2.status, confirmed2.signature);
  console.log('same signature as stored before send', confirmed2.signature === afterCrash?.signature);
  if (confirmed2.signature) {
    console.log('explorer', explorer(confirmed2.signature));
  }

  console.log('\nscenario 3: re-enqueue same idempotency key');
  const recipientBeforeReplay = await balanceOf(chain, recipient.address);
  const sigsBefore = await signaturesFor(chain, recipient.address);
  const replay = await store.enqueue({
    idempotencyKey: key1,
    destination: recipient.address,
    lamports: 1_000_000n,
  });
  console.log('re-enqueue created', replay.created, 'status', replay.record.status, 'signature', replay.record.signature);
  const replayed = await worker.processKey(key1);
  console.log('process after re-enqueue', replayed.action, replayed.record.status, replayed.record.signature);
  const rows = await store.countByKey(key1);
  const recipientAfterReplay = await balanceOf(chain, recipient.address);
  const sigsAfter = await signaturesFor(chain, recipient.address);
  console.log('rows for key', rows);
  console.log('recipient balance before replay', recipientBeforeReplay.toString(), 'after', recipientAfterReplay.toString());
  console.log('recipient signatures before', sigsBefore.join(','));
  console.log('recipient signatures after', sigsAfter.join(','));
  console.log('payer balance end', (await balanceOf(chain, payer.address)).toString());
  console.log('live run end', mtNow());
  await pool.end();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
