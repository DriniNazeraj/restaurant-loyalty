import { loadConfig } from '../config.js';
import { createPool } from '../db/pool.js';
import { loadWalletRuntime } from '../services/wallet/runtime.js';
import { WalletService } from '../services/wallet/service.js';

export function parseResyncArgs(argv: string[]): string {
  const slug = argv[2]?.trim();
  if (!slug || slug.startsWith('-')) {
    throw new Error('Usage: npm run wallet:resync -- <restaurant-slug>');
  }
  return slug;
}

export async function main(argv = process.argv): Promise<void> {
  const slug = parseResyncArgs(argv);
  const config = loadConfig();
  const walletRuntime = loadWalletRuntime(process.env, config.publicAppOrigin);
  if (!walletRuntime) {
    console.error('Google Wallet is not configured. Set GOOGLE_WALLET_MODE=mock, or the real issuer env vars.');
    process.exitCode = 1;
    return;
  }
  console.info(`Google Wallet resync (${walletRuntime.mock ? 'mock mode' : 'configured'}): ${slug}`);

  const pool = createPool(config.databaseUrl);
  try {
    const wallet = new WalletService(pool, walletRuntime, () => new Date());
    const result = await wallet.resyncRestaurantBySlug(slug);
    const style = result.walletHeroStyle ?? 'generic';
    console.info(
      `Updated class and ${result.passCount} pass${result.passCount === 1 ? '' : 'es'} for ${result.name} (walletHeroStyle=${style}). patched=${result.patched} failed=${result.failed}`
    );
    if (result.failed > 0) process.exitCode = 1;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Google Wallet resync failed: ${message}`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

if (process.argv[1]?.includes('walletResync')) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
