/** True on iPhone / iPad (incl. iPadOS, which reports itself as a Mac). Apple Wallet comes later, so no Google badge there. */
export function isIosDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  if (/iPad|iPhone|iPod/.test(navigator.userAgent)) return true;
  return navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
}
