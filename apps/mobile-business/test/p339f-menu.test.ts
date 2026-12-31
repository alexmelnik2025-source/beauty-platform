import React, { createElement as h, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { MenuDetail } from '../src/screens/MenuDetail';
import { newSalonLabels } from '../src/screens/newSalonLabels';
import { chipStyles } from '../src/screens/chipStyles';
import { FilterChip } from '../src/screens/ClientFiltersSheet';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('../src/screens/ShopOrdersScreen', () => ({ ShopOrdersScreen: () => null }));
vi.mock('../src/screens/StaffShopScreen', () => ({ StaffShopScreen: () => null }));
vi.mock('../src/screens/WaitlistSection', () => ({ WaitlistSection: () => null }));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');
afterEach(() => {
  vi.unstubAllGlobals();
});

it.each(['pl', 'en', 'uk', 'ru'] as const)(
  'keeps the empty waitlist navigable and salon labels readable in %s',
  (locale) => {
    vi.stubGlobal('React', React);
    const t = DICTIONARIES[locale];
    const labels = newSalonLabels[locale];
    expect(Object.keys(labels).sort()).toEqual(Object.keys(newSalonLabels.pl).sort());
    for (const label of Object.values(labels)) expect(label.trim()).not.toBe('');
    const menu = h(MenuDetail, {
      page: 'waitlist',
      locale,
      t,
      api: new BusinessApi('', { get: async () => null, set: async () => {} }),
      salon: {
        orgId: 'org',
        locationId: 'loc',
        role: 'staff',
        currency: 'PLN',
        city: '',
        orgName: '',
        locationName: '',
      },
      onBack: vi.fn(),
      date: '2026-12-31',
      today: '2026-12-31',
      timeZone: 'Europe/Warsaw',
      mayFindClients: false,
      reload: 0,
      onBook: vi.fn(),
    });
    const chip = h(FilterChip, { label: labels.locationName, checked: true, onPress: vi.fn() });
    const html = renderToStaticMarkup(
      h('div', { style: { width: 320, fontSize: '200%' } }, menu, chip),
    );
    expect(html).toContain('aria-label="' + t.shop.back + '"');
    expect(html).toContain('aria-label="' + labels.locationName + '"');
    expect(html).toContain('aria-checked="true"');
    for (const style of [chipStyles.button, chipStyles.label]) {
      expect(style.maxWidth).toBe('100%');
      expect(style).not.toHaveProperty('maxHeight');
      expect(style).not.toHaveProperty('height');
    }
  },
);
