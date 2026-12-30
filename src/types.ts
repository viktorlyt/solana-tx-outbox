export type OutboxStatus = 'queued' | 'signed' | 'sent' | 'confirmed' | 'expired' | 'failed';

export interface TransferIntent {
  idempotencyKey: string;
  destination: string;
  lamports: bigint;
}

export interface OutboxRecord {
  id: string;
  idempotencyKey: string;
  destination: string;
  lamports: bigint;
  status: OutboxStatus;
  signature: string | null;
  signedTxBase64: string | null;
  recentBlockhash: string | null;
  lastValidBlockHeight: bigint | null;
  lastError: string | null;
  sendAttempts: number;
  createdAt: Date;
  updatedAt: Date;
  confirmedAt: Date | null;
}

export interface SignatureStatus {
  confirmationStatus: string | null;
  err: unknown;
}

export interface LatestBlockhash {
  blockhash: string;
  lastValidBlockHeight: bigint;
}

export interface SolanaOutboxRpc {
  getLatestBlockhash(): Promise<LatestBlockhash>;
  getBlockHeight(): Promise<bigint>;
  sendTransaction(signedTxBase64: string): Promise<string>;
  getSignatureStatus(signature: string): Promise<SignatureStatus | null>;
}

export interface SignedTransfer {
  signature: string;
  signedTxBase64: string;
  recentBlockhash: string;
  lastValidBlockHeight: bigint;
}

export interface TransactionSigner {
  signTransfer(intent: TransferIntent, lifetime: LatestBlockhash): Promise<SignedTransfer>;
}

export interface OutboxHooks {
  afterSignedBeforeSend?: (record: OutboxRecord) => void | Promise<void>;
}

export interface ProcessResult {
  record: OutboxRecord;
  action: 'signed' | 'sent' | 'rebroadcast' | 'confirmed' | 'expired' | 'failed' | 'waiting' | 'noop';
}
