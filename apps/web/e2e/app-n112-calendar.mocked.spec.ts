import { expect, test, type Page } from '@playwright/test';
import { DICTIONARIES } from '../../mobile-business/src/i18n';
import { auditBase, installAuditSession, salon, useAuditPreview } from './audit-business';
import { chosenTime } from './new-visit';
import { salonVisit } from './visit-fixture';

const preview = useAuditPreview();
const base = '**' + auditBase;
const date = '2027-01-15';
const at = (time: string) => date + 'T' + time + ':00+01:00';
const staff = {
  id: 'staff',
  userId: 'user',
  displayName: 'Anna',
  active: true,
  sortOrder: 0,
  serviceIds: ['cut'],
  days: [{ date, intervals: [{ start: '09:00', end: '14:00' }] }],
};
const service = {
  id: 'cut',
  name: 'Bob',
  durationMinutes: 30,
  priceGrosze: 9000,
  staffIds: [staff.id],
  active: true,
  sortOrder: 0,
};

function visit(time: string, version: number) {
  const end = at(time.slice(0, 2) + ':30');
  return {
    ...salonVisit(date),
    staff,
    service,
    time,
    start: at(time),
    end,
    blockedUntil: end,
    source: 'manual' as const,
    version,
    durationMinutes: service.durationMinutes,
    priceGrosze: service.priceGrosze,
  };
}

async function openCalendar(page: Page) {
  await page.clock.setFixedTime(new Date(at('08:00')));
  await installAuditSession(page, 'staff', {
    blockOwnTime: true,
    viewAllAppointments: false,
  });
  const appointments: ReturnType<typeof visit>[] = [];
  const blocks: unknown[] = [];
  const writes: unknown[] = [];
  await page.route(base + '/staff', (r) => r.fulfill({ json: [staff] }));
  await page.route(base + '/services', (r) => r.fulfill({ json: [service] }));
  await page.route(base + '/calendar?*', (r) =>
    r.fulfill({
      json: {
        from: date,
        to: date,
        location: salon,
        staff: [staff],
        appointments,
        blocks,
        timeOff: [],
      },
    }),
  );
  await page.route(base + '/time-blocks?*', (r) => r.fulfill({ json: blocks }));
  await page.route(base + '/time-blocks', (r) => {
    const block = { ...r.request().postDataJSON(), id: 'break', date, version: 1 };
    blocks.push(block);
    return r.fulfill({ status: 201, json: block });
  });
  await page.route(base + '/availability?*', (r) => {
    // A stale availability response still offers the moved visit's time.
    const times = appointments.length ? ['11:00'] : ['09:00', '11:00'];
    return r.fulfill({
      json: {
        timezone: salon.timezone,
        durationMinutes: 30,
        slots: times.map((time) => ({ date, time, start: at(time), staffIds: [staff.id] })),
      },
    });
  });
  await page.route(base + '/appointments', (r) => {
    const body = r.request().postDataJSON();
    writes.push(body);
    if (appointments.some((a) => a.start === body.start && a.staff.id === body.staffId))
      return r.fulfill({
        status: 409,
        json: { error: { code: 'SLOT_TAKEN', message: 'Conflict' } },
      });
    const created = visit('09:00', 1);
    appointments.push(created);
    return r.fulfill({ status: 201, json: created });
  });
  await page.route(base + '/appointments/visit', (r) => r.fulfill({ json: appointments[0] }));
  await page.route(base + '/appointments/visit/reschedule', (r) => {
    writes.push(r.request().postDataJSON());
    appointments[0] = visit('11:00', 2);
    return r.fulfill({ json: appointments[0] });
  });

  await page.route(base + '/appointments/visit/photos', (r) => r.fulfill({ json: { items: [] } }));
  await page.route(base + '/appointments/visit/reservations', (r) =>
    r.fulfill({ json: { reservations: [], toHandGrosze: 0 } }),
  );
  await page.route(base + '/appointments/visit/products', (r) =>
    r.fulfill({ json: { sales: [], totalGrosze: 0 } }),
  );
  await page.route(base + '/appointments/visit/coupons', (r) =>
    r.fulfill({ json: { applied: [], available: [], tier: null } }),
  );
  await page.route(base + '/products', (r) =>
    r.fulfill({ json: { products: [], sold30Days: [] } }),
  );
  await page.route('**/v1/organizations/org/customers/ewa', (r) =>
    r.fulfill({ json: appointments[0]?.customer }),
  );
  await page.goto(preview());
  return { blocks, writes };
}

for (const locale of ['pl', 'de'] as const)
  for (const width of [320, 390])
    for (const colorScheme of ['light', 'dark'] as const) {
      test.describe(`${locale} ${width}px ${colorScheme}`, () => {
        test.use({
          locale,
          viewport: { width, height: 820 },
          colorScheme,
          isMobile: true,
          hasTouch: true,
        });
        test('specialist books, moves, blocks the old slot and cannot double-book', async ({
          page,
        }) => {
          const t = DICTIONARIES[locale];
          const n = t.newVisit;
          const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true });
          const { blocks, writes } = await openCalendar(page);
          await page.addStyleTag({ content: '* { -webkit-text-size-adjust: 130% !important }' });
          const column = page.getByTestId('calendar-column-staff');
          const morning = column.getByTestId('free-09:00');
          const tap = { position: { x: 20, y: 4 } };
          await morning.click(tap);
          await button(t.touch.visit).click();
          const name = page.getByRole('textbox', { name: n.name, exact: true });
          const save = button(new RegExp('^' + n.save));
          await expect(chosenTime(page, n, '09:00')).toBeVisible();
          await name.fill('Ewa Testowa');
          await page.getByRole('textbox', { name: n.phone, exact: true }).fill('600100200');
          await save.click();
          await button(t.visit.back).click();
          const card = column.getByTestId('calendar-visit-visit');
          await expect(card).toContainText('09:00–09:30');
          await expect(card).toContainText('Ewa');

          await card.click();
          await button(t.visit.move).click();
          await button('11:00').click();
          await button(t.visit.yes).click();
          await expect(page.getByText(t.visit.moved)).toBeVisible();
          await button(t.visit.back).click();
          await expect(card).toContainText('11:00–11:30');

          await morning.click(tap);
          await button(t.blocks.add).click();
          await button(t.salon.save).click();
          await expect(
            column.getByRole('button', { name: t.blocks.title + ' 09:00–10:00' }),
          ).toBeVisible();
          expect(blocks).toMatchObject([
            { staffId: staff.id, start: at('09:00'), end: at('10:00') },
          ]);

          await button(t.day.actions).click();
          await button(n.title).click();
          await button(/^Bob/).click();
          await button('11:00').click();
          await name.fill('Ola');
          await page.getByRole('textbox', { name: n.phone, exact: true }).fill('600100201');
          await save.click();
          const time = page.getByRole('group', { name: n.time, exact: true });
          await expect(time.getByRole('alert')).toBeVisible();
          await expect(time.getByRole('alert')).toContainText(n.problem.taken);
          await expect(name).toHaveValue('Ola');
          expect(writes).toMatchObject([
            {
              serviceId: service.id,
              staffId: staff.id,
              start: at('09:00'),
              customer: { name: 'Ewa Testowa' },
            },
            { version: 1, start: at('11:00') },
            {
              serviceId: service.id,
              staffId: staff.id,
              start: at('11:00'),
              customer: { name: 'Ola' },
            },
          ]);
          await button(n.back).click();
          await expect(column.getByTestId(/^calendar-visit-/)).toHaveCount(1);
          await expect(card).toContainText('Ewa Testowa');
          await expect(card).toContainText('11:00–11:30');
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        });
      });
    }
