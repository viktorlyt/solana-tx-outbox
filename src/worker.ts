import type { OutboxStore } from './store';
import type {
  OutboxHooks,
  OutboxRecord,
  ProcessResult,
  SolanaOutboxRpc,
  TransactionSigner,
} from './types';

function isConfirmed(status: string | null): boolean {
  return status === 'confirmed' || status === 'finalized';
}

function errorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

export class OutboxWorker {
  constructor(
    private readonly store: OutboxStore,
    private readonly rpc: SolanaOutboxRpc,
    private readonly signer: TransactionSigner,
    private readonly hooks: OutboxHooks = {},
  ) {}

  async processKey(idempotencyKey: string): Promise<ProcessResult> {
    const record = await this.store.getByKey(idempotencyKey);
    if (!record) {
      throw new Error(`No outbox row for idempotency key ${idempotencyKey}`);
    }
    return this.processRecord(record);
  }

  async processOpen(): Promise<ProcessResult[]> {
    const open = await this.store.listOpen();
    const results: ProcessResult[] = [];
    for (const record of open) {
      results.push(await this.processRecord(record));
    }
    return results;
  }

  async processRecord(record: OutboxRecord): Promise<ProcessResult> {
    if (record.status === 'confirmed' || record.status === 'expired' || record.status === 'failed') {
      return { record, action: 'noop' };
    }

    let current = record;
    if (current.status === 'queued') {
      current = await this.signOnce(current);
      if (this.hooks.afterSignedBeforeSend) {
        await this.hooks.afterSignedBeforeSend(current);
      }
    }

    return this.sendOrResume(current);
  }

  private async signOnce(record: OutboxRecord): Promise<OutboxRecord> {
    const lifetime = await this.rpc.getLatestBlockhash();
    const signed = await this.signer.signTransfer(record, lifetime);
    return this.store.saveSigned(record.id, signed);
  }

  private async sendOrResume(record: OutboxRecord): Promise<ProcessResult> {
    if (!record.signature || !record.signedTxBase64 || record.lastValidBlockHeight === null) {
      throw new Error(`Outbox row ${record.id} is missing the stored signed transaction`);
    }

    const status = await this.rpc.getSignatureStatus(record.signature);
    if (status?.err) {
      const failed = await this.store.markFailed(record.id, JSON.stringify(status.err));
      return { record: failed, action: 'failed' };
    }
    if (status && isConfirmed(status.confirmationStatus)) {
      const confirmed = await this.store.markConfirmed(record.id);
      return { record: confirmed, action: 'confirmed' };
    }

    const height = await this.rpc.getBlockHeight();
    if (height > record.lastValidBlockHeight) {
      const expired = await this.store.markExpired(
        record.id,
        `Block height ${height.toString()} passed last valid block height ${record.lastValidBlockHeight.toString()}`,
      );
      return { record: expired, action: 'expired' };
    }

    const wasAlreadySent = record.status === 'sent' || record.sendAttempts > 0;
    let sendError: string | null = null;
    try {
      await this.rpc.sendTransaction(record.signedTxBase64);
    } catch (error) {
      sendError = errorText(error);
    }
    const sent = await this.store.markSent(record.id, sendError);

    const afterSend = await this.rpc.getSignatureStatus(sent.signature ?? record.signature);
    if (afterSend?.err) {
      const failed = await this.store.markFailed(sent.id, JSON.stringify(afterSend.err));
      return { record: failed, action: 'failed' };
    }
    if (afterSend && isConfirmed(afterSend.confirmationStatus)) {
      const confirmed = await this.store.markConfirmed(sent.id);
      return { record: confirmed, action: 'confirmed' };
    }

    return { record: sent, action: wasAlreadySent ? 'rebroadcast' : 'sent' };
  }
}
