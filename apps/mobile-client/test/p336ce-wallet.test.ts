import { buyWords } from '../src/screens/voucher/buyWords';
import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { WalletProgress } from '../src/screens/WalletProgress';
import { WalletTabs } from '../src/screens/WalletTabs';
import { walletWords } from '../src/screens/walletWords';
import { GiftCard } from '../src/screens/voucher/GiftCard';
import { ShareVoucher } from '../src/screens/voucher/ShareVoucher';
import { compactVoucherCode, voucherLookupCode } from '../src/voucherCode';
import type { ClientVoucher } from '../src/api';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 2, fontScale: 2 }),
}));
vi.mock('../src/screens/useLargeText', () => vi.importActual('../src/screens/useLargeText.native'));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const card = {
  salonName: 'Studio',
  currency: 'PLN',
  code: 'abcd-1234-efgh-5678-ijkl',
  amountGrosze: Number.MAX_SAFE_INTEGER,
};
it.each(LOCALES)('keeps wallet labels and the last grosz in %s at double text size', (locale) => {
  const words = walletWords[locale];
  const tabs = render(
    createElement(WalletTabs, { locale, label: ' ', selected: 'bonuses', onSelect: vi.fn() }),
  );
  expect(tabs).toContain('aria-orientation="vertical"');
  expect(tabs).toContain(`aria-label="${words.subtitle}"`);
  for (const label of [words.bonuses, words.vouchers])
    expect(tabs).toContain(`aria-label="${label}"`);
  const bar = render(
    createElement(WalletProgress, { label: words.vouchers, value: 1, total: 10000 }),
  );
  expect(bar).toContain(`aria-label="${words.vouchers}"`);
  expect(bar).toContain('aria-valuenow="0.01"');
  const html = render(createElement(GiftCard, { locale, ...card }));
  expect(html.replace(/\s/g, '')).toContain('90071992547409,91zł');
  expect(html).toContain('ABCD 1234 EFGH 5678 IJKL');
  expect(html).toContain(
    `aria-label="${DICTIONARIES[locale].voucherCheck.code} A B C D 1 2 3 4 E F G H 5 6 7 8 I J K L"`,
  );
  expect(voucherLookupCode(card.code)).toBe('ABCD1234EFGH5678IJKL');
});

it.each([-1, 100.5])('does not present malformed %s grosze as a real price', (amountGrosze) => {
  expect(render(createElement(GiftCard, { ...card, locale: 'en', amountGrosze }))).toContain('>—<');
});

it.each([null, undefined, 1234, ' - - ', 'A'.repeat(21)])('ignores malformed code %p', (value) => {
  const code = value as string;
  expect(compactVoucherCode(code)).toBeNull();
  expect(voucherLookupCode(code)).toBeNull();
  expect(
    render(
      createElement(ShareVoucher, {
        locale: 'en',
        voucher: { ...card, code, canGive: true } as ClientVoucher,
      }),
    ),
  ).toBe('');
});

it('offers no actions for a missing voucher', () => {
  expect(
    render(
      createElement(ShareVoucher, { locale: 'en', voucher: JSON.parse('null') as ClientVoucher }),
    ),
  ).toBe('');
});

it.each([{ amountGrosze: 100.5 }, { canGive: 'false' }])(
  'allows copying but not sending with invalid data %j',
  (changes) => {
    const voucher = { ...card, canGive: true, ...changes } as ClientVoucher;
    const html = render(createElement(ShareVoucher, { locale: 'en', voucher }));
    expect(html).toContain(buyWords.en.copy);
    expect(html).not.toContain(buyWords.en.send);
  },
);
