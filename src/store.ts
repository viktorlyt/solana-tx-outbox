import { Pool } from 'pg';
import type { OutboxRecord, OutboxStatus, TransferIntent } from './types';

interface Row {
  id: string;
  idempotency_key: string;
  destination: string;
  lamports: string;
  status: OutboxStatus;
  signature: string | null;
  signed_tx_base64: string | null;
  recent_blockhash: string | null;
  last_valid_block_height: string | null;
  last_error: string | null;
  send_attempts: number;
  created_at: Date;
  updated_at: Date;
  confirmed_at: Date | null;
}

function mapRow(row: Row): OutboxRecord {
  return {
    id: String(row.id),
    idempotencyKey: row.idempotency_key,
    destination: row.destination,
    lamports: BigInt(row.lamports),
    status: row.status,
    signature: row.signature,
    signedTxBase64: row.signed_tx_base64,
    recentBlockhash: row.recent_blockhash,
    lastValidBlockHeight: row.last_valid_block_height === null ? null : BigInt(row.last_valid_block_height),
    lastError: row.last_error,
    sendAttempts: row.send_attempts,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    confirmedAt: row.confirmed_at,
  };
}

export class OutboxStore {
  constructor(private readonly pool: Pool) {}

  async migrate(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS solana_tx_outbox (
        id BIGSERIAL PRIMARY KEY,
        idempotency_key TEXT NOT NULL UNIQUE,
        destination TEXT NOT NULL,
        lamports BIGINT NOT NULL,
        status TEXT NOT NULL,
        signature TEXT UNIQUE,
        signed_tx_base64 TEXT,
        recent_blockhash TEXT,
        last_valid_block_height BIGINT,
        last_error TEXT,
        send_attempts INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        confirmed_at TIMESTAMPTZ
      )
    `);
  }

  async enqueue(intent: TransferIntent): Promise<{ record: OutboxRecord; created: boolean }> {
    const inserted = await this.pool.query<Row>(
      `INSERT INTO solana_tx_outbox (idempotency_key, destination, lamports, status)
       VALUES ($1, $2, $3, 'queued')
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING *`,
      [intent.idempotencyKey, intent.destination, intent.lamports.toString()],
    );
    if (inserted.rows[0]) {
      return { record: mapRow(inserted.rows[0]), created: true };
    }
    const existing = await this.getByKey(intent.idempotencyKey);
    if (!existing) {
      throw new Error(`Idempotency key ${intent.idempotencyKey} was not stored`);
    }
    return { record: existing, created: false };
  }

  async getByKey(idempotencyKey: string): Promise<OutboxRecord | null> {
    const result = await this.pool.query<Row>(
      'SELECT * FROM solana_tx_outbox WHERE idempotency_key = $1',
      [idempotencyKey],
    );
    return result.rows[0] ? mapRow(result.rows[0]) : null;
  }

  async listOpen(): Promise<OutboxRecord[]> {
    const result = await this.pool.query<Row>(
      `SELECT * FROM solana_tx_outbox
       WHERE status IN ('queued', 'signed', 'sent')
       ORDER BY id ASC`,
    );
    return result.rows.map(mapRow);
  }

  async countByKey(idempotencyKey: string): Promise<number> {
    const result = await this.pool.query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM solana_tx_outbox WHERE idempotency_key = $1',
      [idempotencyKey],
    );
    return Number(result.rows[0]?.count ?? 0);
  }

  async saveSigned(
    id: string,
    signed: {
      signature: string;
      signedTxBase64: string;
      recentBlockhash: string;
      lastValidBlockHeight: bigint;
    },
  ): Promise<OutboxRecord> {
    const result = await this.pool.query<Row>(
      `UPDATE solana_tx_outbox
       SET status = 'signed',
           signature = $2,
           signed_tx_base64 = $3,
           recent_blockhash = $4,
           last_valid_block_height = $5,
           updated_at = NOW()
       WHERE id = $1 AND status = 'queued' AND signature IS NULL
       RETURNING *`,
      [
        id,
        signed.signature,
        signed.signedTxBase64,
        signed.recentBlockhash,
        signed.lastValidBlockHeight.toString(),
      ],
    );
    if (result.rows[0]) {
      return mapRow(result.rows[0]);
    }
    const current = await this.pool.query<Row>('SELECT * FROM solana_tx_outbox WHERE id = $1', [id]);
    if (!current.rows[0]) {
      throw new Error(`Outbox row ${id} not found`);
    }
    return mapRow(current.rows[0]);
  }

  async markSent(id: string, error: string | null): Promise<OutboxRecord> {
    const result = await this.pool.query<Row>(
      `UPDATE solana_tx_outbox
       SET status = CASE WHEN status = 'confirmed' THEN status ELSE 'sent' END,
           send_attempts = send_attempts + 1,
           last_error = $2,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id, error],
    );
    return mapRow(result.rows[0]);
  }

  async markConfirmed(id: string): Promise<OutboxRecord> {
    const result = await this.pool.query<Row>(
      `UPDATE solana_tx_outbox
       SET status = 'confirmed',
           confirmed_at = COALESCE(confirmed_at, NOW()),
           last_error = NULL,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id],
    );
    return mapRow(result.rows[0]);
  }

  async markExpired(id: string, reason: string): Promise<OutboxRecord> {
    const result = await this.pool.query<Row>(
      `UPDATE solana_tx_outbox
       SET status = 'expired',
           last_error = $2,
           updated_at = NOW()
       WHERE id = $1 AND status IN ('signed', 'sent')
       RETURNING *`,
      [id, reason],
    );
    if (result.rows[0]) {
      return mapRow(result.rows[0]);
    }
    const current = await this.pool.query<Row>('SELECT * FROM solana_tx_outbox WHERE id = $1', [id]);
    return mapRow(current.rows[0]);
  }

  async markFailed(id: string, reason: string): Promise<OutboxRecord> {
    const result = await this.pool.query<Row>(
      `UPDATE solana_tx_outbox
       SET status = 'failed',
           last_error = $2,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id, reason],
    );
    return mapRow(result.rows[0]);
  }

  async rebuildExpired(id: string): Promise<OutboxRecord> {
    const result = await this.pool.query<Row>(
      `UPDATE solana_tx_outbox
       SET status = 'queued',
           signature = NULL,
           signed_tx_base64 = NULL,
           recent_blockhash = NULL,
           last_valid_block_height = NULL,
           last_error = NULL,
           updated_at = NOW()
       WHERE id = $1 AND status = 'expired'
       RETURNING *`,
      [id],
    );
    if (!result.rows[0]) {
      throw new Error('Rebuild is only safe after the stored transaction is marked expired');
    }
    return mapRow(result.rows[0]);
  }
}
