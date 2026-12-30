import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      'solana-tx-outbox': resolve(__dirname, 'src/index.ts'),
    },
  },
});
