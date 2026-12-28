import { defineConfig } from 'vitest/config';

// Os testes compartilham um banco: arquivos rodam em sequência.
export default defineConfig({ test: { fileParallelism: false, testTimeout: 15_000 } });
