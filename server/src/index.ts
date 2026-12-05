import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { createApp } from './app.js';
import { loadWalletRuntime } from './services/wallet/runtime.js';

const config = loadConfig();
const pool = createPool(config.databaseUrl);
const wallet = loadWalletRuntime(process.env, config.publicAppOrigin);
console.info(`Google Wallet: ${wallet ? (wallet.mock ? 'mock mode' : 'configured') : 'not configured'}`);
const app = createApp({
  pool,
  jwtSecret: config.jwtSecret,
  corsOrigins: config.corsOrigins,
  publicAppOrigin: config.publicAppOrigin,
  wallet,
});

const server = app.listen(config.port, () => {
  console.info(`Restaurant Loyalty API listening on http://localhost:${config.port}`);
});

function shutdown() {
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
