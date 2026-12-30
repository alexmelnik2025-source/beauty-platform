import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, createElement, isValidElement, type ReactNode } from 'react';
import { BusinessApi, type VisitVoucherBalance } from '../src/api';
import { splitVoucher, visitMoney } from '../src/checkout';
import { DICTIONARIES, fill, LOCALES } from '../src/i18n';
import { useVoucherBalance, VoucherSplit } from '../src/screens/VoucherSplit';

type Button = {
  accessibilityLabel: string;
  accessibilityRole: string;
  accessibilityState: { selected: boolean; disabled: boolean };
  disabled: boolean;
  onPress(): void;
};
const buttons: Button[] = [];
const lines: string[] = [];
function plain(node: ReactNode): string {
  if (Array.isArray(node)) return node.map(plain).join('');
  if (isValidElement<{ children: ReactNode }>(node)) return plain(node.props.children);
  return String(node ?? '');
}
jest.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children: ReactNode }) => children,
  Text: ({ children }: { children: ReactNode }) => {
    lines.push(plain(children));
    return null;
  },
}));
jest.mock('../src/ui', () => ({
  colors: {},
  Pressable: (props: Button) => {
    buttons.push(props);
    return null;
  },
}));
jest.mock('../src/screens/TillCloseSection', () => ({
  dayRead: (_: AbortSignal, request: Promise<unknown>) => request,
}));

let root: { render(node: ReactNode): void; unmount(): void };
beforeEach(() => {
  buttons.length = lines.length = 0;
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { createRoot } = jest.requireActual<{ createRoot(container: object): typeof root }>(
    'react-dom/client',
  );
  root = createRoot({
    nodeType: 11,
    addEventListener() {},
    ownerDocument: { addEventListener() {} },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
});

function lookup() {
  const api = new BusinessApi('', { get: async () => null, set: async () => {} });
  const read = jest.spyOn(api, 'visitVoucherBalance');
  const salon = {
    orgId: 'org',
    orgName: 'Org',
    locationId: 'loc',
    locationName: 'Salon',
    city: '',
    role: 'owner',
    currency: 'PLN',
  } as const;
  let result: ReturnType<typeof useVoucherBalance>;
  function Probe({ code, refusal }: { code: string; refusal?: Error }) {
    result = useVoucherBalance({ api, salon, visitId: 'visit', code, t: DICTIONARIES.pl, refusal });
    return null;
  }
  async function render(code = 'abcd-1234', refusal?: Error) {
    await act(async () => root.render(createElement(Probe, { code, refusal })));
    return result;
  }
  return { read, render };
}
const active = (balanceGrosze: number): VisitVoucherBalance => ({
  status: 'active',
  validUntil: null,
  balanceGrosze,
});

it('rejects a malformed status even if it converts to the active key', async () => {
  const { read, render } = lookup();
  read.mockResolvedValue({ ...active(500), status: ['active'] } as unknown as VisitVoucherBalance);
  expect(await render()).toEqual({ error: DICTIONARIES.pl.error.generic });
});

it('ignores a late response and refreshes once after payment refusal', async () => {
  const { read, render } = lookup();
  let resolve!: (balance: VisitVoucherBalance) => void;
  read
    .mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    )
    .mockResolvedValueOnce(active(200))
    .mockResolvedValueOnce(active(1));
  expect(await render('abcd')).toEqual({ loading: false });
  expect(await render('abcd-123!')).toEqual({ error: DICTIONARIES.pl.vouchers.notFound });
  expect(read).not.toHaveBeenCalled();
  expect(await render()).toEqual({ loading: true });
  expect(read.mock.calls[0]?.[3]).toBe('ABCD1234');
  const code = 'EFGH1234';
  expect(await render(code)).toEqual({ balanceGrosze: 200 });
  expect(read.mock.calls[0]?.[4]?.aborted).toBe(true);
  await act(async () => resolve(active(999)));
  expect(await render(code)).toEqual({ balanceGrosze: 200 });
  const refusal = new Error('Balance changed');
  expect(await render(code, refusal)).toEqual({ balanceGrosze: 1 });
  expect(await render(code, refusal)).toEqual({ balanceGrosze: 1 });
  expect(read).toHaveBeenCalledTimes(3);
});

it.each(LOCALES)('labels the one-grosz top-up and selected method in %s', async (locale) => {
  const t = DICTIONARIES[locale];
  const w = t.checkout;
  const setMethod = jest.fn();
  const money = (n: number) => visitMoney(n, 'PLN', locale, true);
  await act(async () =>
    root.render(
      createElement(VoucherSplit, {
        t,
        locale,
        currency: 'PLN',
        balanceGrosze: 999,
        split: splitVoucher(999, 1000, 1000),
        method: 'card',
        setMethod,
        disabled: false,
      }),
    ),
  );
  const topUp = fill(w.topUp, { amount: money(1) });
  expect(lines).toEqual([fill(w.onVoucher, { amount: money(999) }), topUp]);
  expect(buttons).toHaveLength(3);
  for (const [index, id] of (['cash', 'card', 'blik'] as const).entries()) {
    const button = buttons[index]!;
    expect(button).toMatchObject({
      accessibilityRole: 'button',
      accessibilityLabel: topUp + ': ' + w.restBy[id],
      accessibilityState: { selected: id === 'card', disabled: false },
      disabled: false,
    });
    button.onPress();
    expect(setMethod).toHaveBeenNthCalledWith(index + 1, id);
  }
  expect(setMethod).toHaveBeenCalledTimes(3);
});

it.each([1000, 1001])(
  'shows the remaining balance without payment buttons for %i grosze',
  async (balanceGrosze) => {
    const t = DICTIONARIES.pl;
    await act(async () =>
      root.render(
        createElement(VoucherSplit, {
          t,
          locale: 'pl',
          currency: 'PLN',
          balanceGrosze,
          split: splitVoucher(balanceGrosze, 1000, 1000),
          setMethod: jest.fn(),
          disabled: false,
        }),
      ),
    );
    expect(lines[1]).toBe(
      fill(t.checkout.voucherTakes, {
        amount: visitMoney(1000, 'PLN', 'pl', true),
        left: visitMoney(balanceGrosze - 1000, 'PLN', 'pl', true),
      }),
    );
    expect(buttons).toHaveLength(0);
  },
);

it('clears a failed lookup when the code is re-entered', async () => {
  const { read, render } = lookup();
  read.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(active(100));
  expect(await render()).toEqual({ error: expect.any(String) });
  expect(await render('')).toEqual({ loading: false });
  expect(await render()).toEqual({ balanceGrosze: 100 });
  expect(read).toHaveBeenCalledTimes(2);
});

it('disables every top-up method while checkout is pending', async () => {
  await act(async () =>
    root.render(
      createElement(VoucherSplit, {
        t: DICTIONARIES.pl,
        locale: 'pl',
        currency: 'PLN',
        balanceGrosze: 500,
        split: splitVoucher(500, 1000, 1000),
        setMethod: jest.fn(),
        disabled: true,
      }),
    ),
  );
  expect(buttons).toHaveLength(3);
  for (const button of buttons) {
    expect(button.disabled).toBe(true);
    expect(button.accessibilityState.disabled).toBe(true);
  }
});
