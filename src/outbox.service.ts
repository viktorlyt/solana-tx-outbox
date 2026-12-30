import type { OutboxStore } from './store';
import type { OutboxWorker } from './worker';
import type { OutboxRecord, ProcessResult, TransferIntent } from './types';

export class SolanaTxOutboxService {
  constructor(
    private readonly store: OutboxStore,
    private readonly worker: OutboxWorker,
  ) {}

  migrate(): Promise<void> {
    return this.store.migrate();
  }

  enqueueTransfer(intent: TransferIntent): Promise<{ record: OutboxRecord; created: boolean }> {
    return this.store.enqueue(intent);
  }

  getByKey(idempotencyKey: string): Promise<OutboxRecord | null> {
    return this.store.getByKey(idempotencyKey);
  }

  processKey(idempotencyKey: string): Promise<ProcessResult> {
    return this.worker.processKey(idempotencyKey);
  }

  processOpen(): Promise<ProcessResult[]> {
    return this.worker.processOpen();
  }

  rebuildExpired(idempotencyKey: string): Promise<OutboxRecord> {
    return this.store.getByKey(idempotencyKey).then((record) => {
      if (!record) {
        throw new Error(`No outbox row for idempotency key ${idempotencyKey}`);
      }
      return this.store.rebuildExpired(record.id);
    });
  }
}
