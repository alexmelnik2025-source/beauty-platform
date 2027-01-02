import { expect, it, vi } from 'vitest';
import { parseDeepLink } from '../src/deepLink';
import { checkContact } from '../src/booking';

vi.mock('../src/config', () => ({ WEB_URL: 'https://salons.example' }));

const staffId = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

it.each([
  'beauty-client:///b/studio',
  'https://salons.example/pl/b/studio',
  'https://salons.example/s/studio',
  'exp://localhost/--/b/studio',
])('keeps booking parameters after trailing slashes on %s', (base) => {
  const url = base + '///?utm_source=qr&staff=' + staffId + '#book';
  // A link with only a specialist opens the specialist's own page (N21).
  expect(parseDeepLink(url)).toEqual({ slug: 'studio', specialist: staffId });
  expect(parseDeepLink(url.replace('#', '&step=service#'))).toEqual({
    slug: 'studio',
    preset: { staffId },
  });
});

it.each(['+048600100200', '00048600100200'])(
  'reports an invalid calling code on the phone field: %s',
  (phone) => {
    expect(
      checkContact({
        name: 'Anna',
        email: 'anna@example.com',
        phone,
        acceptTerms: true,
        marketingConsent: false,
      }),
    ).toEqual({ ok: false, problem: 'phone' });
  },
);
