import { polishMarket, salonCountriesPath } from './location-countries';
import { seedBusinessLocale } from './business-locale';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type {
  Location,
  OpenVisits,
  PermissionCatalog,
  StaffList,
  StaffStatement,
} from '../../mobile-business/src/api';
import { serveApp } from './mobile-app';

export function useAuditPreview() {
  let app: Awaited<ReturnType<typeof serveApp>>;
  test.beforeAll(async () => {
    app = await serveApp('mobile-business');
  });
  test.afterAll(() => app?.server.close());
  return () => app.url;
}

const organization = '/v1/organizations/org';
export const auditBase = `${organization}/locations/loc`;
const createdAt = '2026-11-01T08:00:00Z';
export const salon: Location = {
  id: 'loc',
  organizationId: 'org',
  name: 'Studio DR',
  slug: 'studio-dr',
  country: 'PL',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
  addressLine: 'Rynek 1',
  city: 'Warszawa',
  postalCode: '00-001',
  state: null,
  latitude: null,
  longitude: null,
  phone: null,
  email: null,
  defaultLocale: 'pl',
  slotStepMinutes: 15,
  minLeadMinutes: 60,
  bookingHorizonDays: 60,
  clientCancelDeadlineMinutes: 120,
  reminderHoursBefore: 24,
  waitlistHoldMinutes: 0,
  rebookReminderDays: 0,
  rebookReminderText: null,
  onlineBookingEnabled: false,
  shopFulfillment: ['pickup_at_salon'],
  shopReservationDays: 7,
  askMood: false,
  askDrink: false,
  drinks: [],
  askNote: false,
  languages: ['pl'],
  description: null,
  bookingTerms: null,
  privacyPolicy: null,
  version: 1,
  createdAt,
  updatedAt: createdAt,
};

const defaults: PermissionCatalog['me']['permissions'] = {
  createOwnAppointments: true,
  changeOwnAppointments: true,
  bookOutsideHours: false,
  blockOwnTime: false,
  viewClientContacts: false,
  viewClientHistory: false,
  viewClientNotes: false,
  editClientNotes: false,
  viewAllAppointments: true,
  manageAllAppointments: false,
  viewOwnEarnings: false,
  // Access levels (PR #152): a plain "Specjalista" has no sections.
  sellVouchers: false,
  manageShop: false,
  manageServices: false,
  manageTeam: false,
  viewReports: false,
  manageSettings: false,
  frontDesk: false,
};

const tokens = { accessToken: 'audit-access', refreshToken: 'audit-refresh' };
const catalog = Object.entries(defaults).map(([key, value]) => ({ key, default: value }));
type AuditRole = PermissionCatalog['me']['role'];

function salonReads(role: AuditRole) {
  const staff: StaffList = [
    {
      id: 'staff',
      locationId: 'loc',
      userId: role === 'staff' ? 'user' : null,
      displayName: 'Anna',
      handle: 'anna',
      skills: [],
      active: true,
      languages: ['pl'],
      specialties: [],
      customSpecialty: null,
      serviceIds: [],
      bio: null,
      sortOrder: 0,
      version: 1,
      photoUrl: null,
      createdAt,
      updatedAt: createdAt,
    },
  ];
  return {
    '/v1/me': {
      user: {
        id: 'user',
        name: 'Anna',
        email: 'audit@example.com',
        locale: 'pl',
        emailVerified: true,
      },
      organizations: [{ id: 'org', name: 'Studio DR', role }],
      isPlatformAdmin: false,
    },
    '/v1/me/notifications/unread-count': { unread: 0 },
    '/v1/me/notifications/open-visits': { total: 0, days: [], visits: [] } satisfies OpenVisits,
    [`${organization}/locations`]: [salon],
    [auditBase]: salon,
    [`${auditBase}/staff`]: staff,
    [`${auditBase}/services`]: [],
    [`${auditBase}/time-blocks`]: [],
  };
}

const readsByRole = {
  owner: salonReads('owner'),
  manager: salonReads('manager'),
  staff: salonReads('staff'),
};

/** A signed-in salon with no bookings. Install scenario-specific routes afterwards to override reads or hold writes. */
export async function installAuditSession(
  page: Page,
  role: PermissionCatalog['me']['role'],
  overrides: Partial<PermissionCatalog['me']['permissions']> = {},
) {
  await seedBusinessLocale(page);
  await page.addInitScript(
    (token) => localStorage.setItem('beauty.business.refreshToken', token),
    tokens.refreshToken,
  );
  const permissions = {
    ...Object.fromEntries(catalog.map((item) => [item.key, role !== 'staff' || item.default])),
    ...overrides,
  };
  const reads: Record<string, unknown> = {
    ...readsByRole[role],
    [salonCountriesPath]: [polishMarket],
    [`${organization}/permissions`]: { permissions: catalog, me: { role, permissions } },
  };
  if (role !== 'staff' || permissions.sellVouchers) {
    reads[`${auditBase}/gift-voucher-orders`] = { currency: salon.currency, orders: [] };
  }
  if (role === 'owner') {
    reads[`${auditBase}/gift-voucher-settings`] = {
      enabled: false,
      presetsGrosze: [10_000, 20_000, 30_000, 40_000],
      minGrosze: 5_000,
      maxGrosze: 200_000,
    };
  }
  if (role !== 'staff' || permissions.manageShop) {
    reads[`${auditBase}/shop/orders`] = { orders: [] };
    reads[`${auditBase}/shop/returns`] = { orders: [] };
  }
  await page.route('**/v1/**', async (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === 'POST' && url.pathname === '/v1/auth/refresh') {
      await route.fulfill({ json: tokens });
      return;
    }
    if (route.request().method() === 'GET') {
      // One branch only: nobody to join a calendar with (N101).
      if (
        url.pathname.startsWith(auditBase + '/staff/') &&
        url.pathname.endsWith('/calendar-link')
      ) {
        await route.fulfill({ json: { linked: null, choices: [], overlaps: [] } });
        return;
      }
      if (url.pathname in reads) {
        await route.fulfill({ json: reads[url.pathname] });
        return;
      }
      if (role === 'staff' && url.pathname === `${auditBase}/my-statement`) {
        const month = url.searchParams.get('month');
        if (month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
          await route.fulfill({
            json: {
              month,
              currency: salon.currency,
              staffName: 'Anna',
              visits: 0,
              revenueGrosze: 0,
              commissionPercent: null,
              commissionGrosze: 0,
              productsGrosze: 0,
              productCommissionPercent: 0,
              productCommissionGrosze: 0,
              tipsGrosze: 0,
              payoutGrosze: 0,
            } satisfies StaffStatement,
          });
          return;
        }
      }
      if (url.pathname.startsWith(auditBase) && url.pathname.endsWith('/last-visit')) {
        await route.fulfill({ json: { lastVisit: null } });
        return;
      }
      if (url.pathname === `${auditBase}/calendar`) {
        await route.fulfill({
          json: {
            from: url.searchParams.get('from'),
            to: url.searchParams.get('to'),
            location: salon,
            staff: [],
            timeOff: [],
            appointments: [],
            blocks: [],
          },
        });
        return;
      }
    }
    await route.fulfill({
      status: 501,
      json: { message: `No audit fixture for ${route.request().method()} ${url.pathname}` },
    });
  });
}

// Wait for the last session lookup before looking for controls on a signed-in screen.
export async function openAuditSalon(page: Page, url: string) {
  await Promise.all([page.waitForResponse('**' + organization + '/locations'), page.goto(url)]);
}

/** Chromium mobile text scaling applies to newly mounted Expo screens as well as the current screen. */
export async function scaleAuditText(page: Page, sample: Locator) {
  await expect(sample).toBeVisible();
  const { before, after } = await sample.evaluate((element) => {
    const fontSize = () => parseFloat(getComputedStyle(element).fontSize);
    const before = fontSize();
    const style = document.createElement('style');
    style.textContent = '* { -webkit-text-size-adjust: 130% !important }';
    document.head.append(style);
    return { before, after: fontSize() };
  });
  expect(after).toBeCloseTo(before * 1.3, 1);
  expect(await page.evaluate(() => innerWidth)).toBe(320);
}

/** Check actual line boxes of rendered words, including text wrapped inside a control. */
export async function expectAuditTextFits(label: Locator) {
  await expect(label).toBeVisible();
  const clipped = await label.evaluate((element) => {
    const words: string[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const box = node.parentElement!.getBoundingClientRect();
      for (const match of (node.textContent ?? '').matchAll(/\S+/gu)) {
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        if (
          [...range.getClientRects()].some(
            (line) =>
              line.left < Math.max(0, box.left) - 1 ||
              line.right > Math.min(innerWidth, box.right) + 1 ||
              line.top < box.top - 1 ||
              line.bottom > box.bottom + 1,
          )
        )
          words.push(match[0]);
      }
    }
    return words;
  });
  expect(clipped, label.toString()).toEqual([]);
}
