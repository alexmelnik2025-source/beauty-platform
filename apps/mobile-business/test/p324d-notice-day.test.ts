import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { DICTIONARIES, LOCALES, fill } from '../src/i18n';
import { newsRows, type Notice } from '../src/notifications';
import { NoticeRow } from '../src/screens/NoticeRow';

vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
const date = '2026-03-30';
const notice: Notice = {
  id: 'n',
  organizationId: 'org',
  appointmentId: null,
  read: true,
  type: 'summary.morning',
  createdAt: '2026-03-29T22:00:00Z',
  data: { locationId: 'loc', date, time: '00:00' },
};

it('changes groups and expires the previous plan at Warsaw midnight after the spring clock change', () => {
  const previous = {
    ...notice,
    createdAt: '2026-03-29T21:59:59Z',
    data: { ...notice.data, date: '2026-03-29' },
  };
  const visit: Notice = { ...previous, id: 'visit', type: 'appointment.created' };
  expect(newsRows([notice, visit, previous], date, 'Europe/Warsaw', 'pl')).toEqual([
    { group: 'today' },
    { notice, arrived: '00:00', first: true, last: true },
    { group: 'yesterday' },
    { notice: visit, arrived: '23:59', first: true, last: true },
  ]);
});

function render(item: Notice, locale: (typeof LOCALES)[number] = 'pl') {
  return renderToStaticMarkup(
    createElement(NoticeRow, {
      notice: item,
      locale,
      t: DICTIONARIES[locale],
      arrived: '00:00',
      first: true,
      last: true,
      open: vi.fn(),
      canOpenShop: true,
      error: null,
      retry: async () => {},
      retryDisabled: false,
    }),
  );
}

it.each(LOCALES)('keeps an unknown read notice without a visit link in %s', (locale) => {
  const html = render(
    { ...notice, type: 'future.event', appointmentId: 42 } as unknown as Notice,
    locale,
  );
  expect(html).toContain(DICTIONARIES[locale].notifications.alerts.unknown);
  expect(html).not.toContain('role="button"');
});

it.each([{ summary: { visits: 0, byStaff: {} } }, { summary: { visits: 0 }, products: 'invalid' }])(
  'keeps zero visits when a morning list is malformed: %j',
  (fields) => {
    const html = render({ ...notice, data: { ...notice.data, ...fields } } as unknown as Notice);
    expect(html).toContain(fill(DICTIONARIES.pl.notifications.alerts.visitsCount, { n: '0' }));
  },
);

it.each(LOCALES)(
  'keeps the full morning text visible and accessible at narrow width in %s',
  (locale) => {
    const name = 'Aleksandra'.repeat(20);
    const product = 'Shampoo'.repeat(30);
    const html = render(
      {
        ...notice,
        data: {
          ...notice.data,
          products: [product],
          summary: {
            visits: 22,
            newClients: 2,
            wishes: [],
            byStaff: [{ staffName: name, visits: 22 }],
          },
        },
      },
      locale,
    );
    for (const text of [name, product]) {
      expect(html.split(text)).toHaveLength(3);
      expect(html.match(/aria-label="[^"]*"/)?.[0]).toContain(text);
    }
  },
);
