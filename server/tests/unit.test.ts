import { describe, expect, it } from 'vitest';
import { REWARD_CODE_ALPHABET, REWARD_CODE_LENGTH } from '../src/schemas.js';
import { normalizePhoneE164 } from '../src/utils/phone.js';
import { generateRewardCode } from '../src/utils/rewardCode.js';
import { buildCsv, escapeCsvCell } from '../src/utils/csv.js';
import { getWeekRangeInTimezone, isBirthdayInWeek, parseBirthdayInput } from '../src/utils/birthday.js';

describe('normalizePhoneE164', () => {
  it('normalizes Albanian phone format variants identically', () => {
    expect(normalizePhoneE164('0691234567')).toBe('+355691234567');
    expect(normalizePhoneE164('+355691234567')).toBe('+355691234567');
    expect(normalizePhoneE164('00355691234567')).toBe('+355691234567');
    expect(normalizePhoneE164('069 123 4567')).toBe('+355691234567');
    expect(normalizePhoneE164('+355 (69) 123-4567')).toBe('+355691234567');
    expect(normalizePhoneE164('355691234567')).toBe('+355691234567');
    expect(normalizePhoneE164('691234567')).toBe('+355691234567');
  });

  it('accepts international E.164 and 00-prefixed numbers', () => {
    expect(normalizePhoneE164('+14155552671')).toBe('+14155552671');
    expect(normalizePhoneE164('00390612345678')).toBe('+390612345678');
  });

  it('rejects invalid phone numbers', () => {
    expect(normalizePhoneE164('')).toBeNull();
    expect(normalizePhoneE164('12345')).toBeNull();
    expect(normalizePhoneE164('+3550691234567')).toBeNull();
    expect(normalizePhoneE164('abc')).toBeNull();
  });
});

describe('generateRewardCode', () => {
  it('generates 6-char codes from the unambiguous alphabet only', () => {
    const allowed = new Set(REWARD_CODE_ALPHABET.split(''));
    for (let i = 0; i < 200; i++) {
      const code = generateRewardCode();
      expect(code).toHaveLength(REWARD_CODE_LENGTH);
      for (const ch of code) {
        expect(allowed.has(ch)).toBe(true);
        expect(['0', 'O', '1', 'I']).not.toContain(ch);
      }
    }
  });
});

describe('CSV escaping and formula injection protection', () => {
  it('prefixes = + - @ tab CR with single quote and quotes commas/quotes', () => {
    expect(escapeCsvCell('=HYPERLINK("http://evil.com","Click")')).toBe(
      '"\'=HYPERLINK(""http://evil.com"",""Click"")"'
    );
    expect(escapeCsvCell('+1234')).toBe("'+1234");
    expect(escapeCsvCell('-cmd')).toBe("'-cmd");
    expect(escapeCsvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(escapeCsvCell('\tpayload')).toBe("'\tpayload");
    expect(escapeCsvCell('\rpayload')).toBe('"\'\rpayload"');

    const csv = buildCsv(['name', 'note'], [['=HYPERLINK("http://x","y")', 'normal, text']]);
    expect(csv).toContain('"\'=HYPERLINK(""http://x"",""y"")"');
    expect(csv).toContain('"normal, text"');
  });
});

describe('birthday week calculation (Europe/Tirane, Mon-Sun, Feb 29, Dec/Jan wrap)', () => {
  it('uses Monday-Sunday calendar week in Europe/Tirane', () => {
    // Thursday Nov 26, 2026 -> week is Mon Nov 23 .. Sun Nov 29
    const thu = new Date('2026-11-26T12:00:00Z');
    const range = getWeekRangeInTimezone(thu, 'Europe/Tirane');
    expect(range.start).toBe('2026-11-23');
    expect(range.end).toBe('2026-11-29');

    expect(isBirthdayInWeek(11, 23, thu, 'Europe/Tirane')).toBe(true); // Monday
    expect(isBirthdayInWeek(11, 29, thu, 'Europe/Tirane')).toBe(true); // Sunday
    expect(isBirthdayInWeek(11, 22, thu, 'Europe/Tirane')).toBe(false); // Previous Sunday
    expect(isBirthdayInWeek(11, 30, thu, 'Europe/Tirane')).toBe(false); // Next Monday
  });

  it('respects Europe/Tirane midnight boundary', () => {
    // Sun Nov 29, 2026 23:30 UTC == Mon Nov 30, 2026 00:30 Europe/Tirane (UTC+1)
    const tiraneMonday = new Date('2026-11-29T23:30:00Z');
    const range = getWeekRangeInTimezone(tiraneMonday, 'Europe/Tirane');
    expect(range.start).toBe('2026-11-30');
    expect(range.end).toBe('2026-12-06');
    expect(isBirthdayInWeek(11, 30, tiraneMonday, 'Europe/Tirane')).toBe(true);
    expect(isBirthdayInWeek(11, 29, tiraneMonday, 'Europe/Tirane')).toBe(false);
  });

  it('treats Feb 29 birthdays as Feb 28 in non-leap years', () => {
    // Non-leap year 2026: Mon Feb 23 .. Sun Mar 1
    const nonLeap = new Date('2026-02-25T12:00:00Z');
    expect(isBirthdayInWeek(2, 29, nonLeap, 'Europe/Tirane')).toBe(true);

    // Non-leap year 2026 week AFTER Feb 28 (Mon Mar 2 .. Sun Mar 8) -> false
    const nextWeek = new Date('2026-03-02T12:00:00Z');
    expect(isBirthdayInWeek(2, 29, nextWeek, 'Europe/Tirane')).toBe(false);

    // Leap year 2024: Mon Feb 26 .. Sun Mar 3 (Feb 28 and Feb 29 both in week)
    const leap = new Date('2024-02-28T12:00:00Z');
    expect(isBirthdayInWeek(2, 29, leap, 'Europe/Tirane')).toBe(true);
  });

  it('handles Dec/Jan year wrap cleanly', () => {
    // Wed Dec 31, 2025 -> Mon 2025-12-29 .. Sun 2026-01-04
    const nye = new Date('2025-12-31T12:00:00Z');
    const range = getWeekRangeInTimezone(nye, 'Europe/Tirane');
    expect(range.start).toBe('2025-12-29');
    expect(range.end).toBe('2026-01-04');
    expect(isBirthdayInWeek(12, 29, nye, 'Europe/Tirane')).toBe(true);
    expect(isBirthdayInWeek(1, 2, nye, 'Europe/Tirane')).toBe(true);
    expect(isBirthdayInWeek(1, 5, nye, 'Europe/Tirane')).toBe(false);
  });

  it('validates calendar dates on birthday input', () => {
    expect(parseBirthdayInput('1996-02-29', 2026)).toEqual({ birthMonth: 2, birthDay: 29, birthYear: 1996 });
    expect(parseBirthdayInput({ month: 2, day: 29 }, 2026)).toEqual({ birthMonth: 2, birthDay: 29, birthYear: null });
    expect(() => parseBirthdayInput('1995-02-29', 2026)).toThrow();
    expect(() => parseBirthdayInput('2000-04-31', 2026)).toThrow();
  });
});

import { contrastRatio, passBackgroundColor, PASS_BACKGROUND_FALLBACK } from '../src/utils/contrast.js';
import { buildClass, buildObject, buildPatch, displayStampCount, heroImageFor } from '../src/services/wallet/passes.js';
import { parseResyncArgs } from '../src/scripts/walletResync.js';

describe('passBackgroundColor (DESIGN.md §12.4b)', () => {
  it('keeps colours that already have at least 4.5:1 against white', () => {
    // Demo-bistro brand, documented as 5.73:1
    const bistro = contrastRatio('#B83A22', '#FFFFFF');
    expect(bistro).toBeCloseTo(5.73, 2);
    expect(passBackgroundColor('#B83A22')).toBe('#B83A22');
    expect(passBackgroundColor('#1A1A1A')).toBe('#1A1A1A');
    expect(passBackgroundColor('#000000')).toBe('#000000');
    expect(passBackgroundColor('#4A5D3A')).toBe('#4A5D3A');
  });

  it('falls back to #1A1A1A when contrast against white is under 4.5:1, or the value is not a hex', () => {
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBe(1);
    expect(passBackgroundColor('#FFFFFF')).toBe(PASS_BACKGROUND_FALLBACK);
    expect(passBackgroundColor('#FFFF00')).toBe(PASS_BACKGROUND_FALLBACK);
    expect(passBackgroundColor('#777777')).toBe(PASS_BACKGROUND_FALLBACK); // ~4.48:1
    expect(passBackgroundColor('#cccccc')).toBe(PASS_BACKGROUND_FALLBACK);
    expect(passBackgroundColor('not-a-color')).toBe(PASS_BACKGROUND_FALLBACK);
    expect(passBackgroundColor('#FFF')).toBe(PASS_BACKGROUND_FALLBACK);
    expect(passBackgroundColor('')).toBe(PASS_BACKGROUND_FALLBACK);
  });

  it('accepts a colour sitting on the 4.5:1 line', () => {
    // #777777 is just under; #767676 is just over (~4.54)
    expect(contrastRatio('#767676', '#FFFFFF')!).toBeGreaterThanOrEqual(4.5);
    expect(passBackgroundColor('#767676')).toBe('#767676');
    expect(contrastRatio('#777777', '#FFFFFF')!).toBeLessThan(4.5);
  });
});

describe('wallet class background', () => {
  const restaurant = {
    slug: 'demo-bistro',
    name: '[PH] Demo Bistro',
    brandColor: '#B83A22',
    stampsRequired: 5,
    stampRewardTitle: 'Free dessert [PH]',
  };

  it('falls back to brandColor when walletBackgroundColor is null or omitted', () => {
    expect(buildClass('iss', 'https://rl.example', restaurant).hexBackgroundColor).toBe('#B83A22');
    expect(buildClass('iss', 'https://rl.example', { ...restaurant, walletBackgroundColor: null }).hexBackgroundColor).toBe(
      '#B83A22'
    );
  });

  it('uses the override when it has at least 4.5:1 against white', () => {
    expect(buildClass('iss', 'https://rl.example', { ...restaurant, walletBackgroundColor: '#2A1A14' }).hexBackgroundColor).toBe(
      '#2A1A14'
    );
  });

  it('sends #1A1A1A when the override is below 4.5:1 against white', () => {
    expect(buildClass('iss', 'https://rl.example', { ...restaurant, walletBackgroundColor: '#FFFFFF' }).hexBackgroundColor).toBe(
      PASS_BACKGROUND_FALLBACK
    );
    expect(buildClass('iss', 'https://rl.example', { ...restaurant, walletBackgroundColor: '#FFFF00' }).hexBackgroundColor).toBe(
      '#1A1A1A'
    );
  });
});

describe('wallet heroImage', () => {
  const base = 'https://rl.example';
  const card = (stampCount: number, stampsRequired: number) => ({
    customerName: 'Elena Kola',
    stampCount,
    stampsRequired,
    rewardTitle: 'Free dessert [PH]',
  });

  it('is stamps-5-{count}.png for a 5-stamp card, including 3/5', () => {
    expect(heroImageFor(base, card(3, 5))).toEqual({
      sourceUri: { uri: 'https://rl.example/wallet/stamps-5-3.png' },
      contentDescription: { defaultValue: { language: 'en', value: '3 of 5 stamps' } },
    });
    expect(buildPatch(base, card(3, 5)).heroImage?.sourceUri.uri).toBe('https://rl.example/wallet/stamps-5-3.png');
  });

  it('is null on a patch when N is not 5, and omitted on insert', () => {
    expect(heroImageFor(base, card(3, 8))).toBeNull();
    expect(buildPatch(base, card(3, 8)).heroImage).toBeNull();
    const obj = buildObject('iss', base, 'demo-bistro', 'iss.rl_demo-bistro_abc', 'rlp_' + 'a'.repeat(32), card(3, 8));
    expect(obj.heroImage).toBeUndefined();
    expect('heroImage' in obj).toBe(false);
  });

  it('clamps the displayed stamps to min(count, N) / N and the hero to min(count, 5) when N is 5', () => {
    expect(displayStampCount(6, 5)).toBe(5);
    const over = buildPatch(base, card(6, 5));
    expect(over.loyaltyPoints.balance.string).toBe('5 / 5');
    expect(over.loyaltyPoints.balance.string).not.toBe('6 / 5');
    expect(over.textModulesData[0]!.header).toBe('Reward Ready');
    expect(over.heroImage?.sourceUri.uri).toBe('https://rl.example/wallet/stamps-5-5.png');
    expect(heroImageFor(base, card(6, 5))?.sourceUri.uri).toBe('https://rl.example/wallet/stamps-5-5.png');

    const stillOpen = buildPatch(base, card(6, 8));
    expect(stillOpen.loyaltyPoints.balance.string).toBe('6 / 8');
    expect(stillOpen.textModulesData[0]!.header).toBe('Reward');
    expect(stillOpen.heroImage).toBeNull();
  });

  it('uses /wallet/<style>/stamps-5-{n}.png when a style is set, and stays null when N is not 5', () => {
    const styled = { ...card(3, 5), walletHeroStyle: 'B-taco' as const };
    expect(heroImageFor(base, styled)?.sourceUri.uri).toBe('https://rl.example/wallet/B-taco/stamps-5-3.png');
    expect(buildPatch(base, styled).heroImage?.sourceUri.uri).toBe('https://rl.example/wallet/B-taco/stamps-5-3.png');
    expect(heroImageFor(base, { ...card(6, 5), walletHeroStyle: 'B-taco' })?.sourceUri.uri).toBe(
      'https://rl.example/wallet/B-taco/stamps-5-5.png'
    );
    expect(heroImageFor(base, { ...card(3, 8), walletHeroStyle: 'B-taco' })).toBeNull();
    expect(heroImageFor(base, { ...card(3, 5), walletHeroStyle: null })?.sourceUri.uri).toBe(
      'https://rl.example/wallet/stamps-5-3.png'
    );
  });

  it('uses /wallet/B-taco-photo/stamps-5-{n}.png when N is 5, and null when N is 3', () => {
    const photo = (stampCount: number, stampsRequired: number) => ({
      ...card(stampCount, stampsRequired),
      walletHeroStyle: 'B-taco-photo' as const,
    });
    expect(heroImageFor(base, photo(0, 5))?.sourceUri.uri).toBe('https://rl.example/wallet/B-taco-photo/stamps-5-0.png');
    expect(heroImageFor(base, photo(3, 5))?.sourceUri.uri).toBe('https://rl.example/wallet/B-taco-photo/stamps-5-3.png');
    expect(heroImageFor(base, photo(5, 5))?.sourceUri.uri).toBe('https://rl.example/wallet/B-taco-photo/stamps-5-5.png');
    expect(buildPatch(base, photo(3, 5)).heroImage?.sourceUri.uri).toBe(
      'https://rl.example/wallet/B-taco-photo/stamps-5-3.png'
    );
    expect(heroImageFor(base, photo(3, 3))).toBeNull();
    expect(buildPatch(base, photo(3, 3)).heroImage).toBeNull();
    const inserted = buildObject('iss', base, 'demo-bistro', 'iss.rl_demo-bistro_abc', 'rlp_' + 'a'.repeat(32), photo(3, 3));
    expect(inserted.heroImage).toBeUndefined();
  });
});

describe('parseResyncArgs', () => {
  it('reads the slug and rejects a missing one', () => {
    expect(parseResyncArgs(['node', 'walletResync.ts', 'serendiville'])).toBe('serendiville');
    expect(() => parseResyncArgs(['node', 'walletResync.ts'])).toThrow(/Usage/);
    expect(() => parseResyncArgs(['node', 'walletResync.ts', '--help'])).toThrow(/Usage/);
  });
});
