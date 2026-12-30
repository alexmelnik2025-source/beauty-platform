import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { ClientApi, DirectorySalon } from '../src/api';
import { useRecentDetails } from '../src/screens/home/useRecentDetails';
import { expect, it, vi } from 'vitest';
import { parseRecent, rememberViewed } from '../src/recent';

const salon = { slug: 'studio', name: 'Studio' };

it('recovers the first usable name even if a damaged entry has the same slug', () => {
  const damaged = { slug: salon.slug, name: '\u0000\u202e\u2066' };
  const saved = [null, { name: 7, slug: 'bad' }, damaged, { slug: ' STUDIO ', name: ' Studio ' }];
  expect(parseRecent(JSON.stringify(saved))).toEqual([salon]);
  expect(rememberViewed([salon], damaged)).toEqual([salon]);
});

it('recovers from truncated storage and preserves visible names with formatting characters', () => {
  const next = { slug: 'next', name: 'Studio 👩‍🎨' };
  const restored = parseRecent('[{"slug":"studio"');
  expect(restored).toEqual([]);
  expect(parseRecent(JSON.stringify(rememberViewed(restored, next)))).toEqual([next]);
});

it('ignores late responses after clearing, reopening the same search and leaving home', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', {});
  const ownerDocument = Object.assign(new EventTarget(), {
    defaultView: { HTMLIFrameElement: class {} },
  });
  const root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: 'DIV',
      ownerDocument,
    }) as unknown as Element,
  );
  const pending: { signal: AbortSignal; finish: (value: unknown) => void }[] = [];
  const api = {
    directory: (_: unknown, { signal }: { signal: AbortSignal }) =>
      new Promise((resolve) => pending.push({ signal, finish: resolve })),
  } as unknown as ClientApi;
  const render = vi.fn<(details: Map<string, DirectorySalon[]>) => void>();
  function History({ recent }: { recent: (typeof salon)[] }) {
    render(useRecentDetails(api, 'pl', true, recent, [], []));
    return null;
  }
  const show = (...recent: (typeof salon)[]) =>
    act(async () => root.render(createElement(History, { recent })));
  const branch = { slug: 'branch', name: salon.name };
  try {
    await show();
    expect(pending).toHaveLength(0);
    await show(salon);
    await show();
    expect(pending[0]!.signal.aborted).toBe(true);
    await show(salon, branch);
    expect(pending).toHaveLength(2);
    // Only the other branch still exists in the directory.
    await act(async () => pending[1]!.finish({ items: [null, {}, branch] }));
    await act(async () => pending[0]!.finish({ items: [salon] }));
    const hits = render.mock.lastCall![0].get(salon.name);
    expect(hits).toEqual([branch]);
    expect(hits?.find((hit) => hit.slug === salon.slug)).toBeUndefined();
    await show();
    expect(render.mock.lastCall![0].size).toBe(0);
    await show(salon);
    await act(async () => pending[2]!.finish({}));
    expect(render.mock.lastCall![0].get(salon.name)).toEqual([]);
    await show();
    await show(salon);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
  expect(pending[3]!.signal.aborted).toBe(true);
  render.mockClear();
  await act(async () => pending[3]!.finish({ items: [salon] }));
  expect(render).not.toHaveBeenCalled();
});
