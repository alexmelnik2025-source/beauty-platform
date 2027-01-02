import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup as render } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClientApi, todayIn, type ClientAppointment, type Slot } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { appointmentFromPush } from '../src/push';
import { SlotList } from '../src/screens/booking/SlotList';
import { VisitCard } from '../src/screens/VisitsScreen';
import { VisitScreen } from '../src/screens/VisitScreen';
import { MoveVisit, useVisitChanges } from '../src/screens/visitChanges';

vi.mock('react-native', () => vi.importActual('react-native-web'));
vi.mock('expo-secure-store', () => ({}));
vi.mock('../src/WishPhotosPicker', () => ({ VisitPhotos: () => null }));

const t = DICTIONARIES.en;
const common = { t, locale: 'en' } as const;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe.each([
  {
    phone: 'Europe/London',
    timezone: 'Europe/Kyiv',
    now: '2027-06-30T21:30:00Z',
    today: '2027-07-01',
    start: '2027-07-01T21:30:00Z',
    date: '2027-07-02',
    time: '00:30',
    day: 'Friday 2 July',
    short: '2 Jul',
    phoneHour: 22,
    deadline: '2027-07-01T20:30:00Z',
    until: '23:30',
  },
  {
    phone: 'Europe/Kyiv',
    timezone: 'Europe/London',
    now: '2027-12-30T23:30:00Z',
    today: '2027-12-30',
    start: '2027-12-31T23:30:00Z',
    date: '2027-12-31',
    time: '23:30',
    day: 'Friday 31 December',
    short: '31 Dec',
    phoneHour: 1,
    deadline: '2027-12-31T22:30:00Z',
    until: '22:30',
  },
])(
  'phone in $phone, salon in $timezone',
  ({ phone, timezone, now, today, start, date, time, day, short, phoneHour, deadline, until }) => {
    const slot: Slot = { start, date, time, staffIds: ['ola'], discountPercent: null };
    const visit: ClientAppointment = {
      id: 'visit',
      start,
      date,
      time,
      timezone,
      end: new Date(Date.parse(start) + 30 * 60000).toISOString(),
      service: { id: 'cut', name: 'Cut', durationMinutes: 30, priceGrosze: 8000 },
      staff: { id: 'ola', displayName: 'Ola' },
      salon: {
        name: 'Studio',
        slug: 'studio',
        addressLine: '',
        postalCode: '',
        state: null,
        city: '',
        phone: null,
      },
      currency: 'PLN',
      status: 'confirmed',
      awaitingApproval: false,
      changeableUntil: deadline,
      canChange: true,
      canChangeWishes: false,
      wishes: { mood: null, drink: null, note: null },
      wishQuestions: { mood: false, drinks: [], note: false },
      coupons: [],
      discountGrosze: 0,
      canRate: false,
      bookAgain: null,
    };

    function setup() {
      vi.stubEnv('TZ', phone);
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(now));
      expect(new Date(start).getHours()).toBe(phoneHour);
      return new ClientApi('', { get: vi.fn(), set: vi.fn() });
    }

    it('starts booking on the salon day and keeps the selected time in My visits', () => {
      setup();
      expect(todayIn(timezone)).toBe(today);
      const slots = render(
        h(SlotList, {
          ...common,
          slots: [slot],
          slotPrices: new Map(),
          currency: 'PLN',
          busy: false,
          holdingSlot: null,
          pickTime: vi.fn(),
        }),
      );
      expect(slots).toContain(`aria-label="${time}"`);
      const card = render(
        h(VisitCard, { ...common, visit, past: false, onOpen: vi.fn(), onBook: vi.fn() }),
      );
      expect(card).toContain(`${time} · Cut`);
      expect(card.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')).toContain(short);
    });

    it.each(['client_reminder', 'client_reminder_days'] as const)(
      'matches %s with the appointment opened from it',
      async (type) => {
        const api = setup();
        const { appointmentPushText } = await vi.importActual<{
          appointmentPushText(
            kind: typeof type,
            locale: 'en',
            data: { salonName: string; serviceName: string; startAt: Date; timeZone: string },
          ): { body: string };
        }>('../../api/src/client-push/client-push.texts');
        const { body } = appointmentPushText(type, 'en', {
          salonName: visit.salon.name,
          serviceName: visit.service.name,
          startAt: new Date(start),
          timeZone: timezone,
        });
        expect(body).toContain(short);
        expect(body).toContain(time);
        const id = appointmentFromPush({ type, appointmentId: visit.id });
        expect(id).toBe(visit.id);
        const detail = render(
          h(VisitScreen, {
            ...common,
            api,
            visit,
            onBack: vi.fn(),
            onBook: vi.fn(),
            onChanged: vi.fn(),
            onSessionEnded: vi.fn(),
          }),
        );
        expect(detail).toContain(`${time} · ${day}`);
        expect(detail).toContain(until);
      },
    );

    it('loads from salon today, confirms the local slot and sends its unchanged UTC instant', async () => {
      const api = setup();
      const original = { ...visit, start: deadline, time: until, date: deadline.slice(0, 10) };
      const free = vi
        .spyOn(api, 'freeTimes')
        .mockResolvedValue({ timezone, serviceId: 'cut', durationMinutes: 30, slots: [slot] });
      const save = vi.spyOn(api, 'reschedule').mockResolvedValue(visit);
      const onVisit = vi.fn();
      let changes!: ReturnType<typeof useVisitChanges<ClientAppointment>>;
      function Panel() {
        changes = useVisitChanges({
          client: api,
          api,
          visit: original,
          t,
          onVisit,
          refresh: vi.fn(),
        });
        return null;
      }
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      vi.stubGlobal('window', {});
      const ownerDocument = Object.assign(new EventTarget(), {
        defaultView: { HTMLIFrameElement: class {} },
      });
      const root = createRoot(
        Object.assign(new EventTarget(), {
          nodeType: 1,
          tagName: 'DIV',
          ownerDocument,
        }) as unknown as Element,
      );
      try {
        await act(async () => root.render(h(Panel)));
        await act(async () => {
          changes.startMoving();
        });
        expect(free).toHaveBeenCalledWith(original, today);
        await act(async () => changes.selectSlot(changes.slots![0]!));
        const question = render(h(MoveVisit, { ...common, visit: original, changes }));
        expect(question).toContain(`Move the visit to ${day} at ${time}?`);
        await act(async () => changes.move(changes.pending!));
        expect(save).toHaveBeenCalledWith(visit.id, start, expect.any(String));
        expect(onVisit).toHaveBeenCalledWith(visit);
      } finally {
        await act(async () => root.unmount());
      }
    });
  },
);
