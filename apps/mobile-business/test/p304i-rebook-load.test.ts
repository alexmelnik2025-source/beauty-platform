import { Children, isValidElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import type { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { RebookOfferSection } from '../src/screens/RebookOfferSection';

vi.mock('react-native', () => ({ Text: 'Text', View: 'View' }));
vi.mock('../src/ui', () => ({ Button: 'Button', ErrorText: 'ErrorText', colors: {} }));
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState(initial: unknown) {
    const i = cursor++;
    if (!(i in slots)) slots[i] = initial;
    return [
      slots[i],
      (next: unknown) => {
        slots[i] = typeof next === 'function' ? next(slots[i]) : next;
      },
    ];
  },
  useEffect(run: () => void, deps: unknown[]) {
    const i = cursor++;
    const previous = slots[i] as unknown[] | undefined;
    if (!previous || deps.some((v, j) => v !== previous[j])) run();
    slots[i] = deps;
  },
}));

let slots: unknown[];
let cursor: number;
const t = DICTIONARIES.ru;
const words = t.visit.rebookOffer;
const incomplete = { enabled: true, available: true };
const available = { ...incomplete, sentAt: null };
const sent = { ...available, sentAt: '2026-12-27T20:15:00Z' };

type Props = { label?: string; onPress?: () => Promise<void>; children?: ReactNode };
function nodes(tree: ReactNode): Props[] {
  return Children.toArray(tree).flatMap((child) =>
    isValidElement<Props>(child) ? [child.props, ...nodes(child.props.children)] : [],
  );
}

async function mount(rebookOffer: ReturnType<typeof vi.fn>, sendRebookOffer = vi.fn()) {
  slots = [];
  const api = { rebookOffer, sendRebookOffer } as unknown as BusinessApi;
  function render() {
    cursor = 0;
    const section = RebookOfferSection({ api, t, orgId: 'o', locationId: 'l', id: 'v' });
    return nodes(section.type(section.props));
  }
  render();
  await new Promise((resolve) => setImmediate(resolve));
  return render;
}

it('offers a status retry instead of sending when the initial response omits sentAt', async () => {
  const read = vi.fn().mockResolvedValueOnce(incomplete).mockResolvedValue(sent);
  const render = await mount(read);
  expect(render().some((n) => n.label === words.send)).toBe(false);
  await render().find((n) => n.label === t.retry)!.onPress!();
  render();
  await new Promise((resolve) => setImmediate(resolve));
  expect(render().some((n) => n.children === words.sent)).toBe(true);
});

it.each([incomplete, {}, available])(
  'checks an unconfirmed POST response %j before another send',
  async (result) => {
    const read = vi.fn().mockResolvedValueOnce(available).mockResolvedValue(sent);
    const post = vi.fn().mockResolvedValue(result);
    const render = await mount(read, post);
    await render().find((n) => n.label === words.send)!.onPress!();
    expect(read).toHaveBeenCalledTimes(2);
    expect(render().some((n) => n.children === words.sent)).toBe(true);
    expect(post).toHaveBeenCalledTimes(1);
  },
);

it('does not re-enable sending on an incomplete check after a lost response', async () => {
  const read = vi.fn().mockResolvedValueOnce(available).mockResolvedValue(incomplete);
  const render = await mount(read, vi.fn().mockRejectedValue(new Error('offline')));
  await render().find((n) => n.label === words.send)!.onPress!();
  expect(render().some((n) => n.label === words.send)).toBe(false);
  expect(render().some((n) => n.label === t.retry)).toBe(true);
});
