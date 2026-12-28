import { expect, it, jest } from '@jest/globals';
import { createElement, type ComponentProps, type CSSProperties, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GiftCard } from '../src/screens/voucher/GiftCard';

jest.mock('react-native', () => ({
  ...jest.requireActual<object>('react-native-web'),
  Text: ({
    children,
    style,
    accessibilityLabel,
    numberOfLines,
    allowFontScaling,
  }: {
    children: ReactNode;
    style: CSSProperties;
    accessibilityLabel?: string;
    numberOfLines?: number;
    allowFontScaling?: boolean;
  }) =>
    createElement(
      'span',
      {
        style,
        'aria-label': accessibilityLabel,
        'data-lines': numberOfLines,
        'data-scaling': allowFontScaling,
      },
      children,
    ),
}));

type Card = ComponentProps<typeof GiftCard>;
function render(props: Partial<Card>) {
  return renderToStaticMarkup(
    createElement(GiftCard, {
      locale: 'pl',
      salonName: 'Studio',
      amountGrosze: 12345,
      currency: 'PLN',
      ...props,
    }),
  ).replace(/\s+/g, ' ');
}

const gift = { to: ' Ada ', from: ' Jan ', message: ' ♥ ' };
it.each<[Card['locale'], string, string, string, string, string]>([
  ['pl', 'Karta podarunkowa', 'Dla: Ada', 'od: Jan', 'Kod karty podarunkowej', 'do 27.12.2027'],
  ['en', 'Gift voucher', 'For Ada', 'from Jan', 'Voucher code', 'until 27/12/2027'],
  ['uk', 'Подарунковий сертифікат', 'Для Ada', 'від Jan', 'Код сертифіката', 'до 27.12.2027'],
  ['ru', 'Подарочный сертификат', 'Для Ada', 'от Jan', 'Код сертификата', 'до 27.12.2027'],
])(
  'renders amounts, preview and issued card in %s',
  (locale, title, recipient, sender, label, until) => {
    for (const [amountGrosze, amount] of [
      [null, '—'],
      [0, '0 zł'],
      [1, '0,01 zł'],
      [100, '1 zł'],
      [12345, '123,45 zł'],
    ] as const) {
      const card = render({ locale, amountGrosze });
      expect(card).toContain(`>${title}<`);
      expect(card).toContain(`>${amount}<`);
    }
    const validUntil = '2027-12-27';
    for (const code of [undefined, '', '   ']) {
      const preview = render({ locale, gift, code, validUntil });
      expect(preview).toContain(`>${recipient}<`);
      expect(preview).toContain('>♥<');
      expect(preview).toContain(`>Studio · ${sender}<`);
      expect(preview).not.toContain('aria-label');
    }
    const issued = render({ locale, gift, code: 'ABCD2345', validUntil });
    expect(issued).toContain(`aria-label="${label} A B C D 2 3 4 5"`);
    expect(issued).toContain('>ABCD 2345<');
    expect(issued).toContain(`>Studio · ${until}<`);
  },
);

it('falls back to the gift title when recipient data is missing', () => {
  const partial = { from: ' Jan ' } as Card['gift'];
  const card = render({ gift: partial, salonName: '   ' });
  expect(card).toContain('>Karta podarunkowa<');
  expect(card).toContain('>od: Jan<');
});

it.each(['2027-12', '2027-02-29'])(
  'omits an invalid expiry %s without losing the code',
  (validUntil) => {
    const card = render({ code: 'ABCD2345', validUntil });
    expect(card).toContain('>ABCD 2345<');
    expect(card).toContain('>Studio<');
  },
);

it('allows long salon names to wrap at 320px with enlarged text', () => {
  const salonName = 'Salon'.repeat(40);
  for (const code of [undefined, 'ABCD2345']) {
    const card = render({ salonName, code });
    expect(card).toContain(`>${salonName}<`);
    expect(card).toMatch(new RegExp(`<span [^>]*overflow-wrap:anywhere[^>]*>${salonName}<`));
    expect(card).not.toContain('data-lines');
    expect(card).not.toContain('data-scaling="false"');
  }
});
