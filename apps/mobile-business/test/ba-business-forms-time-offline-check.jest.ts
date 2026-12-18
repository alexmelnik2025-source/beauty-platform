import { expect, it, jest } from '@jest/globals';
import { createElement, type ReactNode } from 'react';
import { restoreSalonDrafts } from '../src/formDrafts';
import { FormField } from '../src/formFields';
import { DICTIONARIES, LOCALES } from '../src/i18n';
import { OfflineBanner } from '../src/OfflineBanner';

Object.assign(globalThis, { __DEV__: false });
jest.mock('react-native', () => jest.requireActual('react-native-web'));
const { renderToStaticMarkup: render } = jest.requireActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it('clears saved drafts and persists independent edits even if one field exceeds quota', async () => {
  const records = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      get length() {
        return records.size;
      },
      key: (index: number) => [...records.keys()][index],
      getItem: (key: string) => records.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (key.endsWith('.large')) throw new Error('QuotaExceededError');
        records.set(key, value);
      },
      removeItem: (key: string) => records.delete(key),
    },
  });
  try {
    const open = () => restoreSalonDrafts('user', 'org', 'salon');
    const drafts = await open();
    drafts.set('service.name', '', 'Cut');
    const saved = drafts.snapshot();
    drafts.set('large', '', 'notes');
    drafts.set('client.name', '', 'Anna');
    drafts.clear('service.', saved);
    expect(drafts.get('large')?.value).toBe('notes');
    const restored = await open();
    expect(restored.get('service.name')).toBeUndefined();
    expect(restored.get('client.name')?.value).toBe('Anna');
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

it.each(LOCALES)(
  '%s keeps the input hint alongside its error and labels the busy retry',
  (locale) => {
    const t = DICTIONARIES[locale];
    const html = render(
      createElement(FormField, {
        error: t.services.problem.name,
        'aria-describedby': 'hint',
        accessibilityLabel: t.services.name,
      }),
    );
    const id = html.match(/aria-describedby="hint ([^"]+)"/)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain('id="' + id + '"');
    for (const side of ['top', 'right', 'bottom', 'left'])
      expect(html).toContain('border-' + side + '-width:1px');
    expect(html).toContain('aria-invalid="true"');
    const banner = render(createElement(OfflineBanner, { t, notice: { retrying: true } }));
    expect(banner).toContain('aria-label="' + t.offline.retry + '"');
    expect(banner).toContain('aria-disabled="true"');
    expect(banner).toContain('aria-busy="true"');
    expect(render(createElement(OfflineBanner, { t, notice: null }))).toBe('');
  },
);
