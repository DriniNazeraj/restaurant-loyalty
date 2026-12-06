import type { WalletHeroStyle } from '../../schemas.js';
import type { LoyaltyClass, LoyaltyObject, LoyaltyObjectPatch, WalletImage, WalletMessage } from './client.js';
import { passBackgroundColor } from '../../utils/contrast.js';

export const PASS_TOKEN_PREFIX = 'rlp_';
/** Generic restaurant logo. The front end serves this at client/public/wallet/logo.png. */
export const WALLET_LOGO_PATH = '/wallet/logo.png';
/** Hero stamp art only exists for a 5-stamp card. */
export const WALLET_HERO_STAMPS_REQUIRED = 5;

export interface PassRestaurant {
  slug: string;
  name: string;
  brandColor: string;
  stampsRequired: number;
  stampRewardTitle: string;
  /** null / omitted = pass background is brandColor. Does not change the site theme. */
  walletBackgroundColor?: string | null;
}

export interface PassCardState {
  customerName: string;
  stampCount: number;
  stampsRequired: number;
  rewardTitle: string;
  /** null / omitted = generic /wallet/stamps-5-{n}.png */
  walletHeroStyle?: WalletHeroStyle | null;
}

export function classIdFor(issuerId: string, slug: string): string {
  return `${issuerId}.rl_${slug}`;
}

export function heroImageFor(publicBaseUrl: string, card: PassCardState): WalletImage | null {
  if (card.stampsRequired !== WALLET_HERO_STAMPS_REQUIRED) return null;
  const count = Math.min(WALLET_HERO_STAMPS_REQUIRED, Math.max(0, Math.trunc(card.stampCount)));
  const style = card.walletHeroStyle;
  const path = style
    ? `/wallet/${style}/stamps-5-${count}.png`
    : `/wallet/stamps-5-${count}.png`;
  return {
    sourceUri: { uri: `${publicBaseUrl}${path}` },
    contentDescription: {
      defaultValue: { language: 'en', value: `${count} of ${WALLET_HERO_STAMPS_REQUIRED} stamps` },
    },
  };
}

export function buildClass(issuerId: string, publicBaseUrl: string, r: PassRestaurant): LoyaltyClass {
  return {
    id: classIdFor(issuerId, r.slug),
    issuerName: r.name,
    programName: 'Stamp Card',
    reviewStatus: 'UNDER_REVIEW',
    hexBackgroundColor: passBackgroundColor(r.walletBackgroundColor ?? r.brandColor),
    programLogo: {
      sourceUri: { uri: `${publicBaseUrl}${WALLET_LOGO_PATH}` },
      contentDescription: { defaultValue: { language: 'en', value: `${r.name} logo` } },
    },
    textModulesData: [
      {
        id: 'how',
        header: 'How It Works',
        body: `One stamp per visit. ${r.stampsRequired} stamps = ${r.stampRewardTitle}.`,
      },
    ],
  };
}

export function displayStampCount(stampCount: number, stampsRequired: number): number {
  return Math.max(0, Math.min(Math.trunc(stampCount), stampsRequired));
}

export function buildPatch(publicBaseUrl: string, card: PassCardState): LoyaltyObjectPatch {
  const ready = card.stampCount >= card.stampsRequired;
  const shown = displayStampCount(card.stampCount, card.stampsRequired);
  return {
    accountName: card.customerName,
    loyaltyPoints: { label: 'Stamps', balance: { string: `${shown} / ${card.stampsRequired}` } },
    textModulesData: [
      ready
        ? { id: 'reward', header: 'Reward Ready', body: `Show this card to staff for your ${card.rewardTitle}.` }
        : { id: 'reward', header: 'Reward', body: `${card.rewardTitle} at ${card.stampsRequired} stamps` },
    ],
    // Always set: Image when N=5, JSON null otherwise so a PATCH clears a leftover hero (Google's delete semantics).
    heroImage: heroImageFor(publicBaseUrl, card),
  };
}

export function buildRewardReadyMessage(rewardTitle: string): WalletMessage {
  return { header: 'Your Reward Is Ready', body: `Show your card for ${rewardTitle}.`, messageType: 'TEXT_AND_NOTIFY' };
}

export function buildObject(
  issuerId: string,
  publicBaseUrl: string,
  restaurantSlug: string,
  objectId: string,
  passToken: string,
  card: PassCardState
): LoyaltyObject {
  const patch = buildPatch(publicBaseUrl, card);
  const object: LoyaltyObject = {
    ...patch,
    id: objectId,
    classId: classIdFor(issuerId, restaurantSlug),
    state: 'ACTIVE',
    accountName: card.customerName,
    barcode: { type: 'QR_CODE', value: passToken, alternateText: '' },
  };
  // On insert, omit a null hero rather than sending "heroImage": null (the field isn't there yet).
  if (object.heroImage === null) delete object.heroImage;
  return object;
}

