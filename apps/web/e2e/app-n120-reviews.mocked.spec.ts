import { expect, test } from '@playwright/test';
import { de } from '../../mobile-business/src/locales/de';
import { pl } from '../../mobile-business/src/locales/pl';
import { DICTIONARIES, fill } from '../../mobile-client/src/i18n';
import { visitCopy } from '../../mobile-client/src/locales/visitCopy';
import { auditBase, installAuditSession, useAuditPreview } from './audit-business';
import { serveApp } from './mobile-app';

const business = useAuditPreview();
let client: Awaited<ReturnType<typeof serveApp>>;
test.beforeAll(async () => {
  client = await serveApp('mobile-client');
});
test.afterAll(() => client?.server.close());

const salon = {
  name: 'Studio DR',
  slug: 'studio-dr',
  city: 'Warszawa',
  addressLine: 'Rynek 1',
  timezone: 'Europe/Warsaw',
  currency: 'PLN',
};
const visits = ['Broda', 'Fryzura'].map((name, i) => ({
  id: 'visit' + i,
  salon,
  status: 'completed',
  service: { id: 'service' + i, name, durationMinutes: 30, priceGrosze: 7000 },
  staff: { id: 'ola', displayName: 'Ola' },
  timezone: salon.timezone,
  currency: salon.currency,
  date: '2026-12-01',
  time: i ? '10:00' : '11:00',
  start: '2026-12-01T0' + (9 - i) + ':00:00Z',
  end: '2026-12-01T0' + (9 - i) + ':30:00Z',
  coupons: [],
  discountGrosze: 0,
  bookAgain: null,
}));
const updatedAt = '2026-12-02T10:00:00.000Z';
const message = 'Równe cięcie';
const secret = 'Proszę o ciszę';
const reply = 'Dziękujemy za opinię';

type Entry = {
  rating: number;
  text: string;
  private?: boolean;
  reply: string | null;
  repliedAt: string | null;
  id: string;
  serviceName: string;
  updatedAt: string;
};

function reviews(items: Entry[]) {
  return {
    enabled: true,
    count: items.length,
    average: items.reduce((sum, item) => sum + item.rating, 0) / items.length,
    stars: [1, 2, 3, 4, 5].map((n) => items.filter((item) => item.rating === n).length),
    staff: [],
    services: [],
    unanswered: items.filter((item) => !item.reply).length,
    nextBefore: null,
    items,
  };
}

for (const locale of ['pl', 'de'] as const)
  for (const width of [320, 390])
    for (const colorScheme of ['light', 'dark'] as const)
      test.describe(`${locale} ${width} ${colorScheme}`, () => {
        test.use({ locale, viewport: { width, height: 844 }, colorScheme, isMobile: true });
        test('N120: publish, send privately, reply and change stars', async ({ page, context }) => {
          const t = DICTIONARIES[locale];
          const b = { pl, de }[locale];
          const r = b.reviews;
          const entries = new Map<string, Entry>();
          const writes: unknown[] = [];
          await page.addInitScript(() => localStorage.setItem('beauty.client.session', 'n120'));
          await page.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
          for (const [path, json] of Object.entries({
            me: { email: 'test@example.com', locale },
            'appointments?scope=upcoming': { items: [] },
            'appointments?scope=past': { items: visits },
            waitlist: { items: [] },
            'me/summary': { completed: 2, salons: 1, spent: [] },
          }))
            await page.route('**/v1/client/' + path, (route) => route.fulfill({ json }));
          for (const visit of visits) {
            const base = '**/v1/client/appointments/' + visit.id;
            await page.route(base, (route) => route.fulfill({ json: visit }));
            await page.route(base + '/photos', (route) => route.fulfill({ json: { items: [] } }));
            await page.route(base + '/products/used', (route) =>
              route.fulfill({ json: { products: [] } }),
            );
            await page.route(base + '/review', (route) => {
              const req = route.request();
              if (req.method() === 'PUT') {
                const body = req.postDataJSON();
                writes.push({ id: visit.id, ...body });
                entries.set(visit.id, {
                  id: visit.id,
                  customerName: 'Anna',
                  staffName: 'Ola',
                  serviceName: visit.service.name,
                  visitStartAt: visit.start,
                  createdAt: updatedAt,
                  updatedAt,
                  reply: null,
                  repliedAt: null,
                  ...entries.get(visit.id),
                  ...body,
                });
              }
              return route.fulfill({
                json: { canReview: true, review: entries.get(visit.id) ?? null },
              });
            });
          }
          const card = page.getByRole('region', { name: t.review.title });
          const stars = (n: number) => fill(t.review.outOf, { n: String(n) });
          async function openVisit(service: string) {
            await page.goto(client.url);
            await page.getByRole('tab', { name: t.appTitle, exact: true }).click();
            await page.getByRole('tab', { name: visitCopy[locale].pastTab }).click();
            await page.getByRole('button', { name: new RegExp(service + ', Studio DR') }).click();
          }
          // Who sees the review is asked once the stars are chosen.
          const rate = (n: number) => card.getByRole('radio', { name: stars(n) }).click();
          async function send(n: number, text: string) {
            await rate(n);
            await card.getByRole('textbox').fill(text);
            await card.getByRole('button', { name: t.review.send }).click();
            await expect(card.getByRole('img', { name: stars(n) })).toBeVisible();
          }
          await openVisit('Broda');
          await rate(4);
          await expect(card.getByRole('button', { name: t.review.shareAll })).toHaveAttribute(
            'aria-pressed',
            'true',
          );
          await send(4, message);
          await openVisit('Fryzura');
          await rate(1);
          await card.getByRole('button', { name: t.review.shareSalon }).click();
          await expect(card.getByText(t.review.shareSalonHint)).toBeVisible();
          await send(1, secret);
          await expect(card.getByText('🔒 ' + t.review.privateMark)).toBeVisible();
          expect(writes).toEqual([
            { id: 'visit0', rating: 4, text: message },
            { id: 'visit1', rating: 1, text: secret, private: true },
          ]);

          const owner = await context.newPage();
          await installAuditSession(owner, 'owner');
          await owner.route('**' + auditBase + '/reviews*', (route) =>
            route.fulfill({ json: reviews([...entries.values()]) }),
          );
          const replies: unknown[] = [];
          await owner.route('**' + auditBase + '/reviews/visit0/reply', (route) => {
            const body = route.request().postDataJSON();
            replies.push(body);
            const item = entries.get('visit0')!;
            item.reply = body.text;
            item.repliedAt = '2026-12-03T10:00:00.000Z';
            return route.fulfill({ json: item });
          });
          await owner.goto(business());
          await owner.getByRole('tab', { name: b.navigation.more, exact: true }).click();
          await owner.getByRole('button', { name: r.open, exact: true }).click();
          await expect(owner.getByText(secret)).toBeVisible();
          await expect(
            owner.getByRole('group').filter({ hasText: secret }).getByText(r.privateMessage),
          ).toBeVisible();
          await expect(owner.getByText(message)).toBeVisible();
          await owner
            .getByRole('group')
            .filter({ hasText: message })
            .getByRole('button', { name: r.reply, exact: true })
            .click();
          await owner.getByRole('textbox', { name: r.replyLabel }).fill(reply);
          await owner.getByRole('button', { name: r.replySave, exact: true }).click();
          await expect(owner.getByText(reply, { exact: true })).toBeVisible();
          expect(replies).toEqual([
            { text: reply, expectedUpdatedAt: updatedAt, expectedRepliedAt: null },
          ]);

          const base = '**/v1/public/locations/' + salon.slug;
          await page.route(base, (route) =>
            route.fulfill({
              json: {
                ...salon,
                description: '',
                languages: [],
                photos: [],
                categories: [],
                staff: [],
                services: [],
                openingHours: [],
                todayHours: { date: '2026-12-01', intervals: [] },
              },
            }),
          );
          await page.route(base + '/free-today', (route) =>
            route.fulfill({ json: { staffIds: [] } }),
          );
          await page.route(base + '/reviews*', (route) =>
            route.fulfill({ json: reviews([...entries.values()].filter((item) => !item.private)) }),
          );
          async function checkPublic(n: number) {
            await page.goto(client.url + '/' + locale + '/b/' + salon.slug);
            await page.getByRole('tab', { name: t.salon.about, exact: true }).click();
            const list = page.getByRole('region', { name: t.salonReviews.title });
            await expect(list.getByText(message)).toBeVisible();
            await expect(list.getByText(reply, { exact: true })).toBeVisible();
            await expect(list.getByRole('img', { name: stars(n), exact: true })).toBeVisible();
            await expect(
              list.getByText(fill(t.salonReviews.summary, { average: n + ',0', count: '1' })),
            ).toBeVisible();
            await expect(page.getByText(secret)).toHaveCount(0);
          }
          await checkPublic(4);
          await openVisit('Broda');
          await expect(card.getByText(reply, { exact: true })).toBeVisible();
          await card.getByRole('button', { name: t.review.change }).click();
          await expect(card.getByRole('textbox')).toHaveValue(message);
          await card.getByRole('radio', { name: stars(5) }).click();
          await card.getByRole('button', { name: t.review.send }).click();
          await expect(card.getByRole('img', { name: stars(5) })).toBeVisible();
          expect(writes).toHaveLength(3);
          expect(writes[2]).toEqual({ id: 'visit0', rating: 5, text: message });
          await checkPublic(5);
        });
      });
