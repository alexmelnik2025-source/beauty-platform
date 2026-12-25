import { expect, test } from '@playwright/test';

test("the visit behind the link from the email shows the price after the visit's discount", async ({
  page,
}) => {
  await page.route('**/v1/public/appointments/discount-token**', (route) =>
    route.fulfill({
      json: {
        id: 'visit',
        status: 'confirmed',
        date: '2027-01-12',
        time: '10:35',
        start: '2027-01-12T09:35:00.000Z',
        end: '2027-01-12T10:55:00.000Z',
        timezone: 'Europe/Warsaw',
        currency: 'PLN',
        service: { id: 's', name: 'Włosy i broda', durationMinutes: 80, priceGrosze: 20000 },
        staff: { id: 'ola', displayName: 'Ola' },
        salon: {
          slug: 'studio',
          name: 'Studio',
          addressLine: 'Prosta 1',
          city: 'Warszawa',
          postalCode: '00-001',
          phone: null,
        },
        changeableUntil: '2027-01-12T07:35:00.000Z',
        canChange: true,
        awaitingApproval: false,
        wishes: { mood: null, drink: null, note: null },
        wishQuestions: { mood: false, note: false, drinks: [] },
        canChangeWishes: false,
        coupons: [],
        discountGrosze: 4000,
      },
    }),
  );
  await page.goto('/pl/m/discount-token');
  await expect(page.getByText(/^Włosy i broda · Ola · 160,00\s*zł$/)).toBeVisible();
});
