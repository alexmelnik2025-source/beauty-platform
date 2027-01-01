import { createElement as h, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { DirectorySalon } from '../src/api';
import { DICTIONARIES, fill } from '../src/i18n';
import { OpenNow } from '../src/OpenNow';
import { DiscountedTime } from '../src/screens/DiscountedTime';
import { SalonAction } from '../src/screens/SalonAction';
import { visibleTab, type Tab } from '../src/screens/salonSections';

vi.mock('react-native', () => vi.importActual('react-native-web'));
const { renderToStaticMarkup: render } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

const t = DICTIONARIES.pl;
afterEach(() => vi.restoreAllMocks());

it('expires a full day off at Kathmandu midnight and uses the next shift only after refresh', () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-01T18:15:00Z'));
  const dayOff: DirectorySalon['todayHours'] = [];
  const status = (todayHours: DirectorySalon['todayHours'], timezone = 'Asia/Kathmandu') =>
    render(h(OpenNow, { salon: { timezone, todayHours }, locale: 'pl', t }));
  const closed = `aria-label="${t.salon.closedNow}"`;
  expect(status(dayOff)).toContain(closed);
  clock.mockReturnValue(Date.parse('2027-01-02T18:14:59Z'));
  expect(status(dayOff)).toContain(closed);
  expect(status(dayOff, 'Europe/Warsaw')).toContain(closed);

  clock.mockReturnValue(Date.parse('2027-01-02T18:15:00Z'));
  expect(status(dayOff)).toBe('');
  expect(status(dayOff, 'Europe/Warsaw')).toContain(closed);
  const fresh = [{ start: '00:01', end: '02:00' }];
  expect(status(fresh)).toContain(fill(t.salon.opensToday, { time: '00:01' }));
  clock.mockReturnValue(Date.parse('2027-01-02T18:16:00Z'));
  expect(status(fresh)).toContain(fill(t.salon.openUntil, { time: '02:00' }));
});

it('offers only the time when there is neither a discount nor a list price', () => {
  const html = render(
    h(DiscountedTime, {
      time: '00:15',
      percent: 0,
      labels: t.visit,
      disabled: false,
      onPress: vi.fn(),
    }),
  );
  expect(html).toContain('aria-label="00:15"');
  expect(html).toContain('>00:15<');
  expect(html).not.toMatch(/·|−\d+%|line-through/);
});

it('omits a blank action and uses a lone hint once as the visible and spoken title', () => {
  const action = (hint: string) =>
    render(
      h(SalonAction, {
        icon: 'gift',
        title: ' ',
        label: '',
        hint,
        expanded: false,
        onPress: vi.fn(),
      }),
    );
  expect(action('  ')).toBe('');
  const title = t.salon.shopHint;
  const html = action(`  ${title}  `);
  expect(html).toContain(`aria-label="${title}"`);
  expect(html.split(`>${title}<`)).toHaveLength(2);
  expect(html).not.toContain('aria-describedby');
});

it('tracks the last populated section as trailing sections disappear at the end of the page', () => {
  const offsets = new Map<Tab, number>([
    ['services', 0],
    ['team', 240],
    ['about', 360],
  ]);
  const active = () => visibleTab(180, true, (tab) => offsets.get(tab));
  expect(active()).toBe('about');
  offsets.delete('about');
  expect(active()).toBe('team');
  offsets.clear();
  expect(active()).toBe('services');
});
