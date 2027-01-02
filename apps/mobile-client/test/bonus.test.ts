import { createElement, type ReactNode } from 'react';
import { BonusesView } from '../src/screens/BonusesView';
import { describe, expect, it, vi } from 'vitest';
import { ClientApi, type ClientLoyaltyCard, type TokenStore } from '../src/api';
import { bonusMoney, extraBadge, extraText, formatDate, tierText, rewardText } from '../src/bonus';
import { DICTIONARIES, LOCALES } from '../src/i18n';

const pl = DICTIONARIES.pl;

function reward(
  id: string,
  cost: number,
  missing: number,
  extra: Partial<ClientLoyaltyCard['rewards'][number]> = {},
): ClientLoyaltyCard['rewards'][number] {
  return {
    id,
    name: `Nagroda ${id}`,
    kind: 'discount_percent',
    discountPercent: 25,
    freeServiceName: null,
    serviceNames: [],
    cost,
    missing,
    couponValidityDays: null,
    ...extra,
  };
}

function card(extra: Partial<ClientLoyaltyCard> = {}): ClientLoyaltyCard {
  return {
    organization: { id: 'o1', name: 'Gestalt Barbershop' },
    bookingSlug: 'gestalt',
    currency: 'PLN',
    enabled: true,
    mode: 'stamps',
    balance: 2,
    lifetimeEarned: 5,
    earning: {
      stampsPerVisit: 1,
      pointsPerUnit: 1,
      spendUnitGrosze: 1000,
      minSpendGrosze: 0,
      pointsValidityDays: null,
    },
    next: { rewardId: 'a', missing: 1, visits: 1 },
    rewards: [reward('a', 3, 1), reward('b', 6, 4)],
    coupons: [],
    history: [],
    tier: null,
    bonuses: [],
    ...extra,
  };
}

describe('tier at the salon (10e)', () => {
  const pl = DICTIONARIES.pl;
  it('the tier and how far the next one is', () => {
    expect(tierText(pl, card(), 'pl')).toBeNull();
    expect(
      tierText(
        pl,
        card({
          tier: {
            basis: 'visits',
            periodDays: 365,
            value: 2,
            current: { name: 'Silver', discountPercent: 5 },
            next: { name: 'Gold', threshold: 6, missing: 4 },
          },
        }),
        'pl',
      ),
    ).toEqual({ title: 'Twój poziom: Silver', detail: 'Do poziomu „Gold” brakuje wizyt: 4' });
    const spend = tierText(
      pl,
      card({
        tier: {
          basis: 'spend',
          periodDays: 365,
          value: 0,
          current: null,
          next: { name: 'VIP', threshold: 50_000, missing: 50_000 },
        },
      }),
      'pl',
    );
    expect(spend?.title).toBe('Nie masz jeszcze poziomu');
    expect(spend?.detail).toMatch(/^Do poziomu „VIP” brakuje: 500\s?zł$/);
  });
});

describe('"My bonuses" texts', () => {
  it.each([
    [-5, 'Zniżka 0%'],
    [0, 'Zniżka 0%'],
    [100, 'Zniżka 100%'],
    [125, 'Zniżka 100%'],
  ])(
    'shows a %i percent reward within the full price of the visit',
    (discountPercent, expected) => {
      expect(rewardText(pl, reward('a', 1, 0, { discountPercent }))).toBe(expected);
    },
  );

  it('formats coupons, fractional PLN balances and signed ledger entries', () => {
    expect(rewardText(pl, reward('a', 3, 0))).toBe('Zniżka 25%');
    expect(
      rewardText(pl, reward('a', 3, 0, { kind: 'free_service', freeServiceName: 'Broda' })),
    ).toBe('Gratis: Broda');
    for (const [amount, expected] of [
      [0, '0 zł'],
      [0.05, '+0,05 zł'],
      [-3.42, '-3,42 zł'],
    ] as const) {
      expect(bonusMoney(amount, 'pl', true).replace(/\s/g, ' ')).toBe(expected);
    }
    expect(formatDate('2026-11-04T10:00:00Z', 'en')).toBe('4 Nov 2026');
  });

  it('every language names every history type and coupon status', () => {
    for (const locale of LOCALES) {
      const b = DICTIONARIES[locale].bonuses;
      expect(Object.keys(b.type).sort(), locale).toEqual(
        ['adjust', 'earn', 'expire', 'redeem', 'reverse'].sort(),
      );
      expect(Object.keys(b.coupon).sort(), locale).toEqual(['active', 'expired', 'used']);
    }
  });
});

describe('ClientApi.loyalty', () => {
  it('asks for the bonuses signed in; without a session it does not call the server', async () => {
    const calls: { url: string; auth?: string }[] = [];
    const fetchFn = async (url: string, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, auth: headers.authorization });
      if (url.endsWith('/v1/client/me')) {
        return new Response(JSON.stringify({ id: 'p1', email: 'a@example.com', locale: 'pl' }));
      }
      return new Response(JSON.stringify({ items: [card()] }));
    };
    const store: TokenStore = { get: async () => 'tok-0123456789', set: async () => {} };
    const signedOut = new ClientApi(
      'https://api.test',
      { get: async () => null, set: async () => {} },
      fetchFn,
    );
    await expect(signedOut.loyalty()).rejects.toMatchObject({ status: 401 });
    expect(calls).toHaveLength(0);

    const api = new ClientApi('https://api.test', store, fetchFn);
    await api.restore();
    const res = await api.loyalty();
    expect(res.items[0]?.organization.name).toBe('Gestalt Barbershop');
    expect(calls.at(-1)).toEqual({
      url: 'https://api.test/v1/client/loyalty',
      auth: 'Bearer tok-0123456789',
    });
  });
});

describe('the salon’s bonus rules (task 19)', () => {
  const rule = {
    name: 'Spokojne dni',
    staffNames: ['Kasia'],
    weekdays: [1, 2, 3],
    multiplier: 2,
    extraPoints: 0,
    withinDays: 21,
  };

  it.each([0, -3])(
    'omits a non-positive extra of %i points from the bonus badge',
    (extraPoints) => {
      expect(extraBadge({ ...rule, extraPoints }, 'pl')).toBe('×2');
      expect(extraBadge({ ...rule, extraPoints, multiplier: 1 }, 'pl')).toBe('');
    },
  );

  it('says what is added and when, in the client’s language', () => {
    expect(extraBadge({ ...rule, extraPoints: 5 }, 'pl', 'EUR')).toMatch(/^×2 \+5,00\s€$/);
    expect(extraBadge(rule, 'pl')).toBe('×2');
    expect(extraBadge({ ...rule, multiplier: 1, extraPoints: 5 }, 'pl')).toMatch(/^\+5\s?zł$/);
    expect(extraBadge({ ...rule, extraPoints: 1 }, 'pl')).toMatch(/^×2 \+1\s?zł$/);
    expect(extraText(pl, rule, 'pl')).toBe(
      'pon., wt., śr. · u: Kasia · gdy wracasz w ciągu 21 dni',
    );
    expect(extraText(DICTIONARIES.en, rule, 'en')).toBe(
      'Mon, Tue, Wed · with Kasia · when you come back within 21 days',
    );
    expect(extraText(pl, { ...rule, staffNames: [], weekdays: [7], withinDays: null }, 'pl')).toBe(
      'niedz.',
    );
  });
});

vi.mock('react-native', () => vi.importActual('react-native-web'));

async function renderCards(items: ClientLoyaltyCard[]) {
  const { renderToStaticMarkup } = await vi.importActual<{
    renderToStaticMarkup(node: ReactNode): string;
  }>('react-dom/server');
  return renderToStaticMarkup(
    createElement(BonusesView, { t: pl, locale: 'pl', items, onBook: () => {} }),
  );
}

it('shows each salon balance in its own currency', async () => {
  const markup = await renderCards([
    card({ currency: 'EUR', balance: 100 }),
    card({ organization: { id: 'o2', name: 'Studio' }, currency: 'PLN', balance: 100 }),
  ]);
  expect(markup).toMatch(/>100,00\s€</);
  expect(markup).toMatch(/>100\szł</);
});

it('counts the coupons of every salon in the list and has one collapsed guide on its page', async () => {
  expect(await renderCards([card()])).not.toContain('ⓘ');
  const items = ['A', 'B'].map((id) =>
    card({
      organization: { id, name: id },
      coupons: [
        {
          id,
          code: 'CODE-' + id,
          name: 'Rabat',
          status: 'active',
          kind: 'discount_percent',
          discountPercent: 10,
          freeServiceName: null,
          serviceNames: [],
          usedAt: null,
          createdAt: '2026-12-01',
          expiresAt: '2027-03-10',
        },
      ],
    }),
  );
  // The codes are a tap away, on the page of their salon.
  const list = await renderCards(items);
  expect(list.match(new RegExp(`>${pl.bonuses.coupons}: 1<`, 'g'))).toHaveLength(2);
  expect(list).not.toContain('CODE-');
  const markup = await renderCards([items[0]!]);
  expect(markup.match(/ⓘ/g)).toHaveLength(1);
  expect(markup).not.toContain(pl.bonuses.couponHint);
  expect(markup).not.toContain(pl.bonuses.showHistory);
  expect(markup).toContain(items[0]!.coupons[0]!.code);
});
