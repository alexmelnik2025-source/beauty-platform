import { afterEach, expect, it, vi } from 'vitest';
import { bookingUrl, ClientApi, setRequestLocale } from '../src/api';
import { DICTIONARIES, pickLocale } from '../src/i18n';
import { referralShare, type Referral } from '../src/referral';
import { promoProblem, promoWords } from '../src/screens/booking/promoWords';
import { shareMessage } from '../src/share';

const referral: Referral = {
  code: 'KATE2345',
  friendPercent: 15,
  rewardGrosze: 2000,
  friends: [{ firstName: 'Marta', date: '2026-12-29', status: 'rewarded', rewardGrosze: 2000 }],
};
const salon = 'Studio';
const url = 'https://example.test/en/b/studio';

afterEach(() => setRequestLocale(pickLocale(Intl.DateTimeFormat().resolvedOptions().locale)));

async function signIn() {
  const person = { id: 'kate', email: 'kate@example.test', locale: 'en' };
  const fetchFn = vi.fn().mockResolvedValueOnce(Response.json({ person, token: 'test-session' }));
  const api = new ClientApi('https://api.test', { get: async () => null, set: vi.fn() }, fetchFn);
  await api.verifyCode(person.email, '123456', 'en');
  return { api, fetchFn };
}

it('can invite another friend with the signed-in client’s code after a rewarded visit', async () => {
  const { api, fetchFn } = await signIn();
  fetchFn.mockResolvedValueOnce(
    Response.json({
      items: [{ organization: { name: salon }, bookingSlug: 'studio', referral }],
    }),
  );
  const { items } = await api.loyalty();
  expect(fetchFn).toHaveBeenLastCalledWith(
    'https://api.test/v1/client/loyalty',
    expect.objectContaining({
      headers: expect.objectContaining({ authorization: 'Bearer test-session' }),
    }),
  );
  const card = items[0]!;
  const link = bookingUrl('https://example.test', 'en', card.bookingSlug!);
  const invite = () => referralShare(card.referral!, card.organization.name, link, 'en');
  const first = invite();
  expect(first).toMatchObject({ title: salon, url });
  expect(first.message.match(/KATE2345/g)).toEqual(['KATE2345']);
  expect(first.message).toContain(url);
  expect(first.message).toContain('15%');
  expect(first.message).not.toMatch(/Marta|123456|test-session|kate@example/);
  expect(invite()).toEqual(first);
});

it.each([
  ['PROMO_OWN_CODE', referral.code, promoWords.en.ownCode],
  ['PROMO_USED', 'JANE2345', promoWords.en.used],
])('explains %s when applying an invitation to a booked visit', async (reason, code, message) => {
  const { api, fetchFn } = await signIn();
  fetchFn.mockResolvedValueOnce(Response.json({ error: { code: reason } }, { status: 409 }));
  const result = api
    .applyPromo('visit', code)
    .catch((error: unknown) => promoProblem(error, DICTIONARIES.en, 'en'));
  await expect(result).resolves.toBe(message);
  expect(api.signedIn).toBe(true);
});

it.each(['\u00a0\t\n', 'K\u0410TE2345', 'KATE2\u200b45', 'KATE2345KATE2345'])(
  'drops the previous invitation when the refreshed code is unusable (%j)',
  (code) => {
    const card = { ...referral };
    expect(referralShare(card, salon, url, 'en').message).toContain(referral.code);
    card.code = code;
    expect(referralShare(card, salon, url, 'en')).toEqual(
      shareMessage(DICTIONARIES.en.salon.shareText, salon, url),
    );
  },
);
