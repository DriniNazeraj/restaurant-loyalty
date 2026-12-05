import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import badgeEn from "@/assets/google-wallet/enUS_add_to_google_wallet_add-wallet-badge.svg";
import badgeSq from "@/assets/google-wallet/sq_add_to_google_wallet_add-wallet-badge.svg";
import { isIosDevice } from "@/lib/platform";
import { useActiveTheme } from "@/lib/theme";
import { fetchWalletSaveLink, isQuietWalletError, type WalletSaveLink } from "@/lib/wallet-api";

/** Mock save links (docs/api.md, mock mode) don't open in Google: only show them while developing. */
const SHOW_MOCK_LINK = import.meta.env.DEV || import.meta.env.VITE_WALLET_SHOW_MOCK === "true";

const SAVE_LINK_TIMEOUT_MS = 10_000;
const TAP_GUARD_MS = 1_500;

/** Tests can set `window.__WALLET_SAVE_TIMEOUT_MS` to a shorter hang timeout. */
function saveLinkTimeoutMs(): number {
  const raw = (globalThis as { __WALLET_SAVE_TIMEOUT_MS?: unknown }).__WALLET_SAVE_TIMEOUT_MS;
  return typeof raw === "number" && raw > 0 ? raw : SAVE_LINK_TIMEOUT_MS;
}

function isUsableLink(result: WalletSaveLink): result is WalletSaveLink & { saveUrl: string } {
  return typeof result?.saveUrl === "string" && result.saveUrl.length > 0;
}

/** Google ships the badge in Albanian; the page copy is English, so follow the browser language (English otherwise). */
function pickBadge(): string {
  const lang = typeof navigator === "undefined" ? "" : navigator.language.toLowerCase();
  return lang === "sq" || lang.startsWith("sq-") ? badgeSq : badgeEn;
}

type Props = { slug: string; deviceToken: string };

/**
 * DESIGN.md §12.3. Google's unmodified "Add to Google Wallet" badge, right under the ticket.
 * The save link is fetched after the ticket has rendered and never blocks it (the badge itself is a static asset, not JS). Hidden (no error) on iOS,
 * when Wallet isn't set up (503), and on any failed request. While the request runs the slot keeps its
 * final height (55px badge + 16px padding) so the page doesn't jump, and collapses if the request fails.
 */
export function AddToWalletButton({ slug, deviceToken }: Props) {
  const [ios] = useState(isIosDevice);
  const [link, setLink] = useState<WalletSaveLink | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "hidden">(ios ? "hidden" : "loading");
  const luxe = useActiveTheme() === "luxe";
  const lastTapAt = useRef(0);

  useEffect(() => {
    if (ios) return;
    const ctl = new AbortController();
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      ctl.abort();
      setState("hidden");
    }, saveLinkTimeoutMs());
    fetchWalletSaveLink(slug, deviceToken, ctl.signal)
      .then((result) => {
        if (ctl.signal.aborted) return;
        if (!isUsableLink(result) || (result.mock && !SHOW_MOCK_LINK)) return setState("hidden");
        setLink(result);
        setState("ready");
      })
      .catch((error: unknown) => {
        if (ctl.signal.aborted && !timedOut) return;
        if (!isQuietWalletError(error)) console.warn("Wallet link failed", error);
        setState("hidden");
      })
      .finally(() => window.clearTimeout(timer));
    return () => {
      window.clearTimeout(timer);
      ctl.abort();
    };
  }, [ios, slug, deviceToken]);

  if (state === "hidden") return null;

  const ready = state === "ready" && link && isUsableLink(link);
  return (
    <section
      aria-label="Google Wallet"
      aria-busy={ready ? undefined : true}
      data-testid="wallet-slot"
      className="flex flex-col items-center gap-2 text-center"
    >
      {/* 55px badge + 16px padding on every theme, reserved while the link loads so the page doesn't jump. */}
      <div className={`flex min-h-[71px] items-center justify-center ${luxe ? "" : "p-2"}`}>
        {ready ? (
          <a
            data-testid="wallet-add"
            data-mock={link.mock ? "true" : undefined}
            href={link.saveUrl}
            target="_blank"
            rel="noopener"
            aria-label="Add to Google Wallet"
            className={
              luxe
                ? "inline-flex rounded-xl bg-[#F3EDE2] p-2 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
                : "inline-flex rounded-full focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
            }
            onClick={(event) => {
              const now = Date.now();
              if (now - lastTapAt.current < TAP_GUARD_MS) {
                event.preventDefault();
                return;
              }
              lastTapAt.current = now;
              if (link.mock) {
                event.preventDefault();
                toast.message("Test mode: this link only works with real Google Wallet credentials.");
              }
            }}
          >
            {/* Google's asset, unmodified: 199 x 55 viewBox, rendered at its natural size (55 px high, above the 48 dp minimum). */}
            <img src={pickBadge()} width={199} height={55} alt="" className="block h-[55px] w-[199px] max-w-none" draggable={false} />
          </a>
        ) : null}
      </div>
      {/* While the link loads the caption is laid out but invisible, so the page below doesn't move when the badge arrives. */}
      <p className={`text-sm text-ink-muted ${ready ? "" : "invisible"}`} aria-hidden={ready ? undefined : true}>
        Your stamp card updates by itself when staff add a stamp.
      </p>
    </section>
  );
}
