import { DynamicModule, Module, type Provider } from '@nestjs/common';
import { Pool } from 'pg';
import { createKitRpc, createKitSigner } from './kit-rpc';
import { SolanaTxOutboxService } from './outbox.service';
import { OutboxStore } from './store';
import type { OutboxHooks, SolanaOutboxRpc, TransactionSigner } from './types';
import { OutboxWorker } from './worker';
import type { KeyPairSigner } from '@solana/kit';

export const SOLANA_TX_OUTBOX_OPTIONS = 'SOLANA_TX_OUTBOX_OPTIONS';
export const SOLANA_TX_OUTBOX_POOL = 'SOLANA_TX_OUTBOX_POOL';

export interface SolanaTxOutboxOptions {
  databaseUrl: string;
  rpcUrl: string;
  feePayer: KeyPairSigner;
  rpc?: SolanaOutboxRpc;
  signer?: TransactionSigner;
  hooks?: OutboxHooks;
}

export interface SolanaTxOutboxAsyncOptions {
  imports?: DynamicModule['imports'];
  inject?: Array<string | symbol | (new (...args: never[]) => unknown)>;
  useFactory: (...args: never[]) => Promise<SolanaTxOutboxOptions> | SolanaTxOutboxOptions;
}

const serviceProvider: Provider = {
  provide: SolanaTxOutboxService,
  inject: [SOLANA_TX_OUTBOX_OPTIONS, SOLANA_TX_OUTBOX_POOL],
  useFactory: (options: SolanaTxOutboxOptions, pool: Pool) => {
    const store = new OutboxStore(pool);
    const rpc = options.rpc ?? createKitRpc(options.rpcUrl);
    const signer = options.signer ?? createKitSigner(options.feePayer);
    const worker = new OutboxWorker(store, rpc, signer, options.hooks ?? {});
    return new SolanaTxOutboxService(store, worker);
  },
};

const poolProvider: Provider = {
  provide: SOLANA_TX_OUTBOX_POOL,
  inject: [SOLANA_TX_OUTBOX_OPTIONS],
  useFactory: (options: SolanaTxOutboxOptions) => new Pool({ connectionString: options.databaseUrl }),
};

@Module({})
export class SolanaTxOutboxModule {
  static forRoot(options: SolanaTxOutboxOptions): DynamicModule {
    return {
      module: SolanaTxOutboxModule,
      providers: [
        { provide: SOLANA_TX_OUTBOX_OPTIONS, useValue: options },
        poolProvider,
        serviceProvider,
      ],
      exports: [SolanaTxOutboxService],
    };
  }

  static forRootAsync(options: SolanaTxOutboxAsyncOptions): DynamicModule {
    return {
      module: SolanaTxOutboxModule,
      imports: options.imports ?? [],
      providers: [
        {
          provide: SOLANA_TX_OUTBOX_OPTIONS,
          inject: options.inject ?? [],
          useFactory: options.useFactory,
        },
        poolProvider,
        serviceProvider,
      ],
      exports: [SolanaTxOutboxService],
    };
  }
}
