import {
  address,
  appendTransactionMessageInstruction,
  blockhash,
  createSolanaRpc,
  createTransactionMessage,
  devnet,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  lamports,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type KeyPairSigner,
} from '@solana/kit';
import { getTransferSolInstruction } from '@solana-program/system';
import type {
  LatestBlockhash,
  SignatureStatus,
  SignedTransfer,
  SolanaOutboxRpc,
  TransactionSigner,
  TransferIntent,
} from './types';

export function createKitRpc(rpcUrl: string): SolanaOutboxRpc {
  const rpc = createSolanaRpc(devnet(rpcUrl));

  return {
    async getLatestBlockhash(): Promise<LatestBlockhash> {
      const { value } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send();
      return {
        blockhash: value.blockhash,
        lastValidBlockHeight: value.lastValidBlockHeight,
      };
    },
    async getBlockHeight(): Promise<bigint> {
      return rpc.getBlockHeight({ commitment: 'confirmed' }).send();
    },
    async sendTransaction(signedTxBase64: string): Promise<string> {
      return rpc
        .sendTransaction(signedTxBase64 as Parameters<typeof rpc.sendTransaction>[0], {
          encoding: 'base64',
          skipPreflight: true,
          preflightCommitment: 'confirmed',
          maxRetries: 0n,
        })
        .send();
    },
    async getSignatureStatus(signature: string): Promise<SignatureStatus | null> {
      const { value } = await rpc
        .getSignatureStatuses([signature as Parameters<typeof rpc.getSignatureStatuses>[0][number]], {
          searchTransactionHistory: true,
        })
        .send();
      const status = value[0];
      if (!status) {
        return null;
      }
      return {
        confirmationStatus: status.confirmationStatus ?? null,
        err: status.err,
      };
    },
  };
}

export function createKitSigner(feePayer: KeyPairSigner): TransactionSigner {
  return {
    async signTransfer(intent: TransferIntent, lifetime: LatestBlockhash): Promise<SignedTransfer> {
      const instruction = getTransferSolInstruction({
        source: feePayer,
        destination: address(intent.destination),
        amount: lamports(intent.lamports),
      });
      const message = pipe(
        createTransactionMessage({ version: 0 }),
        (tx) => setTransactionMessageFeePayerSigner(feePayer, tx),
        (tx) =>
          setTransactionMessageLifetimeUsingBlockhash(
            {
              blockhash: blockhash(lifetime.blockhash),
              lastValidBlockHeight: lifetime.lastValidBlockHeight,
            },
            tx,
          ),
        (tx) => appendTransactionMessageInstruction(instruction, tx),
      );
      const signed = await signTransactionMessageWithSigners(message);
      return {
        signature: getSignatureFromTransaction(signed),
        signedTxBase64: getBase64EncodedWireTransaction(signed),
        recentBlockhash: lifetime.blockhash,
        lastValidBlockHeight: lifetime.lastValidBlockHeight,
      };
    },
  };
}
