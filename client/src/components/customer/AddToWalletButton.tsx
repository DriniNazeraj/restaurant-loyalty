import { useEffect, useState } from "react";
import { toast } from "sonner";
import badgeEn from "@/assets/google-wallet/enUS_add_to_google_wallet_add-wallet-badge.svg";
import badgeSq from "@/assets/google-wallet/sq_add_to_google_wallet_add-wallet-badge.svg";
import { isIosDevice } from "@/lib/platform";
import { useActiveTheme } from "@/lib/theme";
import { fetchWalletSaveLink, isQuietWalletError, type WalletSaveLink } from "@/lib/wallet-api";

/** Mock save links (docs/api.md, mock mode) don't open in Google: only show them while developing. */
const SHOW_MOCK_LINK = import.meta.env.DEV || import.meta.env.VITE_WALLET_SHOW_MOCK === "true";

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
 * height so the page doesn't jump: 55px badge, plus 16px of padding on luxe (the light plate).
 */
export function AddToWalletButton({ slug, deviceToken }: Props) {
  const [ios] = useState(isIosDevice);
  const [link, setLink] = useState<WalletSaveLink | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "hidden">(ios ? "hidden" : "loading");
  const luxe = useActiveTheme() === "luxe";

  useEffect(() => {
    if (ios) return;
    const ctl = new AbortController();
    fetchWalletSaveLink(slug, deviceToken, ctl.signal)
      .then((result) => {
        if (ctl.signal.aborted) return;
        if (result.mock && !SHOW_MOCK_LINK) return setState("hidden");
        setLink(result);
        setState("ready");
      })
      .catch((error: unknown) => {
        if (ctl.signal.aborted) return;
        if (!isQuietWalletError(error)) console.warn("Wallet link failed", error);
        setState("hidden");
      });
    return () => ctl.abort();
  }, [ios, slug, deviceToken]);

  if (state === "hidden") return null;

  const ready = state === "ready" && link;
  return (
    <section
      aria-label="Google Wallet"
      aria-busy={ready ? undefined : true}
      data-testid="wallet-slot"
      className="flex flex-col items-center gap-2 text-center"
    >
      {/* Other themes: min-h-14 + p-2 as before. Luxe: reserve 55 + 16px plate padding so the page doesn't jump. */}
      <div className={`flex items-center justify-center ${luxe ? "min-h-[71px]" : "min-h-14 p-2"}`}>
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
