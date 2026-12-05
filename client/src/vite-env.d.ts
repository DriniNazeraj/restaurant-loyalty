/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  /** "true": show the Add to Google Wallet badge for mock-mode save links in a production build (demo only). */
  readonly VITE_WALLET_SHOW_MOCK?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
