import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiError, ClientApi, type Hold, type PromoQuote } from '../src/api';
import { pl } from '../src/locales/pl';
import { promoWords } from '../src/screens/booking/promoWords';
import { useHoldPromo } from '../src/screens/booking/useHoldPromo';

const hold = {
  holdId: 'first',
  holdToken: 'first-token',
  time: '10:00',
  serviceName: 'Cut',
  priceGrosze: 8000,
  currency: 'PLN',
} as Hold;
const later = { ...hold, holdId: 'later', holdToken: 'later-token', time: '11:00' };
const otherService = { ...hold, holdId: 'beard', holdToken: 'beard-token', serviceName: 'Beard' };
const quote: PromoQuote = {
  code: 'WINTER',
  currency: 'PLN',
  priceGrosze: 8000,
  discountGrosze: 1250,
  percent: null,
  totalGrosze: 6750,
};
const newQuote = { ...quote, discountGrosze: 900, totalGrosze: 7100 };

const promoQuote = jest.fn<ClientApi['promoQuote']>();
const api = Object.assign(new ClientApi('', { get: async () => null, set: async () => {} }), {
  promoQuote,
});
const onSessionEnded = jest.fn();
const onHoldLost = jest.fn();
let root: ReturnType<typeof createRoot>;
let promo: ReturnType<typeof useHoldPromo>;

type Given = { selection: Hold; linkCode?: string; personId?: string; active?: boolean };
function Summary({ selection, linkCode, personId = 'anna', active = true }: Given) {
  promo = useHoldPromo({
    api,
    hold: selection,
    personId,
    linkCode,
    active,
    t: pl,
    locale: 'pl',
    onSessionEnded,
    onHoldLost,
  });
  return null;
}

const show = (selection: Hold) =>
  act(async () => root.render(createElement(Summary, { selection })));

async function apply() {
  await act(async () => promo.change('  winter  '));
  await act(async () => promo.apply());
}

function delayQuote() {
  let resolve!: (value: PromoQuote) => void;
  promoQuote.mockReturnValueOnce(
    new Promise<PromoQuote>((done) => {
      resolve = done;
    }),
  );
  return (value: PromoQuote) => act(async () => resolve(value));
}

beforeEach(async () => {
  jest.resetAllMocks();
  jest.useFakeTimers();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: {} });
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
  await show(hold);
});

afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('applies the canonical code and price returned by the server, then removes both with ×', async () => {
  promoQuote.mockResolvedValueOnce(quote);
  await apply();
  expect(promoQuote).toHaveBeenCalledWith(hold, 'winter');
  expect(promo).toMatchObject({ applied: 'WINTER', quote, checking: false, code: '', problem: '' });

  await act(async () => promo.clear());
  expect(promo).toMatchObject({
    applied: undefined,
    quote: null,
    checking: false,
    code: '',
    problem: '',
  });
  await show(later);
  expect(promoQuote).toHaveBeenCalledTimes(1);
});

it.each([
  ['PROMO_NOT_FOUND', promoWords.pl.notFound],
  ['PROMO_EXPIRED', promoWords.pl.expired],
  ['PROMO_USED', promoWords.pl.used],
  ['PROMO_USED_UP', promoWords.pl.usedUp],
  ['PROMO_FIRST_VISIT_ONLY', promoWords.pl.firstVisitOnly],
  ['PROMO_NOT_FOR_SERVICE', promoWords.pl.notForService],
])('explains %s and keeps the code editable', async (reason, problem) => {
  promoQuote.mockRejectedValueOnce(new ApiError(409, 'Rejected', reason));
  await apply();
  expect(promo).toMatchObject({
    problem,
    code: 'winter',
    checking: false,
    applied: undefined,
    quote: null,
  });
  expect(onHoldLost).not.toHaveBeenCalled();
  expect(onSessionEnded).not.toHaveBeenCalled();
});

it.each([
  ['time', later],
  ['service', otherService],
] satisfies [string, Hold][])(
  'blocks booking until the new price arrives after changing %s',
  async (_, next) => {
    promoQuote.mockResolvedValueOnce(quote);
    await apply();
    expect(promo.quote).toMatchObject(quote);

    const finish = delayQuote();
    await show(next);
    expect(promoQuote).toHaveBeenCalledTimes(2);
    expect(promoQuote).toHaveBeenLastCalledWith(next, 'WINTER');
    expect(promo).toMatchObject({ checking: true, quote: null, applied: 'WINTER' });

    await finish(newQuote);
    expect(promo).toMatchObject({
      checking: false,
      quote: newQuote,
      applied: 'WINTER',
      problem: '',
    });
  },
);

it('ignores a late price for the previous time even after the new price is visible', async () => {
  promoQuote.mockResolvedValueOnce(quote);
  await apply();
  const finishOld = delayQuote();
  await show(later);
  expect(promoQuote).toHaveBeenLastCalledWith(later, 'WINTER');
  const latest = { ...later, holdId: 'latest', holdToken: 'latest-token', time: '12:00' };
  promoQuote.mockResolvedValueOnce(newQuote);
  await show(latest);
  expect(promoQuote).toHaveBeenLastCalledWith(latest, 'WINTER');
  expect(promo.quote).toMatchObject(newQuote);

  await finishOld(quote);
  expect(promo).toMatchObject({ checking: false, quote: newQuote, problem: '' });
});

it('ends the session on 401 without losing the held time', async () => {
  promoQuote.mockRejectedValueOnce(new ApiError(401, 'Unauthorized', 'UNAUTHORIZED'));
  await apply();
  expect(onSessionEnded).toHaveBeenCalledTimes(1);
  expect(onHoldLost).not.toHaveBeenCalled();
  expect(promo).toMatchObject({ checking: false, quote: null, problem: '' });
});

it.each(['HOLD_EXPIRED', 'NOT_FOUND'])('reports the lost hold on %s', async (reason) => {
  const error = new ApiError(reason === 'NOT_FOUND' ? 404 : 409, 'Lost', reason);
  promoQuote.mockRejectedValueOnce(error);
  await apply();
  expect(onHoldLost).toHaveBeenCalledTimes(1);
  expect(onHoldLost).toHaveBeenCalledWith(error);
  expect(onSessionEnded).not.toHaveBeenCalled();
  expect(promo).toMatchObject({ checking: false, quote: null, problem: '' });
});

it('allows retry after a network timeout and ignores the timed-out response', async () => {
  const finish = delayQuote();
  await apply();
  expect(promo.checking).toBe(true);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30_000);
  });
  expect(promo).toMatchObject({
    checking: false,
    problem: pl.error.network,
    code: 'winter',
    quote: null,
    applied: undefined,
  });
  await finish(quote);
  expect(promo.quote).toBeNull();
  promoQuote.mockResolvedValueOnce(newQuote);
  await act(async () => promo.apply());
  expect(promo).toMatchObject({ checking: false, problem: '', quote: newQuote });
});

describe('the code of a friend’s link', () => {
  const friendQuote = { ...quote, code: 'ANNA7K2M', referral: true };
  const open = (given: Partial<Given>) =>
    act(async () =>
      root.render(
        createElement(Summary, { key: 'link', selection: hold, linkCode: 'ANNA7K2M', ...given }),
      ),
    );

  it('is seen at once, waits for the summary and is then checked by itself, once', async () => {
    promoQuote.mockResolvedValue(friendQuote);
    await open({ active: false });
    expect(promo.code).toBe('ANNA7K2M');
    expect(promoQuote).not.toHaveBeenCalled();
    await open({});
    expect(promoQuote.mock.calls).toEqual([[hold, 'ANNA7K2M']]);
    expect(promo).toMatchObject({ applied: 'ANNA7K2M', quote: friendQuote, checking: false });
    await open({});
    expect(promoQuote).toHaveBeenCalledTimes(1);
  });

  it('can be removed and does not come back, also for another client', async () => {
    promoQuote.mockResolvedValue(friendQuote);
    await open({});
    await act(async () => promo.clear());
    expect(promo).toMatchObject({ applied: undefined, code: '', quote: null });
    await open({ personId: 'jan' });
    expect(promo.code).toBe('');
    expect(promoQuote).toHaveBeenCalledTimes(1);
  });

  it('outlives a change of the client and is checked for the new one', async () => {
    promoQuote.mockResolvedValue(friendQuote);
    await open({});
    await open({ personId: 'jan' });
    expect(promoQuote).toHaveBeenCalledTimes(2);
    expect(promo.applied).toBe('ANNA7K2M');
  });

  it('stays in the field with the reason when the server refuses it', async () => {
    promoQuote.mockRejectedValue(new ApiError(409, '', 'PROMO_FIRST_VISIT_ONLY'));
    await open({});
    expect(promo).toMatchObject({
      applied: undefined,
      code: 'ANNA7K2M',
      problem: promoWords.pl.firstVisitOnly,
      checking: false,
    });
    expect(promoQuote).toHaveBeenCalledTimes(1);
    // A code typed instead of it is the client's own: the link is forgotten.
    await act(async () => promo.change('WINTER'));
    await act(async () => promo.forget());
    expect(promo.code).toBe('');
  });
});
