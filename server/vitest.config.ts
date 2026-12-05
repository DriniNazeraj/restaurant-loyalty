import { defineConfig } from 'vitest/config';

// API tests reset the shared test database, so test files must not run in parallel.
export default defineConfig({ test: { fileParallelism: false } });
