import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { OutboxService } from '../src/booking/outbox.service';
import {
  createOrgWithLocation,
  createTestApp,
  LOCATION,
  resetState,
  signUp,
  type TestContext,
} from './helpers';
import {
  at,
  bookInSalon,
  bookOnline,
  CLIENT,
  dayAhead,
  deliverPush,
  drainNow,
  outboxRows,
  SALON_EMAIL,
  setUpSalon,
  subjects,
  type Salon,
} from './audit-notif-helpers';

/**
 * Notification audit 08.12.2026 (docs/audit/notification-matrix.md), group "visit events":
 * which e-mails, in-app feed rows and staff web pushes each visit event produces, for whom,
 * in which language, with which links — and that nothing goes to the person who made the change.
 */

let ctx: TestContext;
let salon: Salon;
let day: string;

beforeAll(async () => {
  ctx = await createTestApp();
});

afterAll(async () => {
  await ctx.app.close();
});

beforeEach(async () => {
  await resetState(ctx);
  salon = await setUpSalon(ctx);
  day = dayAhead(4);
});

const feedTypes = async (user: { auth: { Authorization: string } }) =>
  (await ctx.http().get('/v1/me/notifications').set(user.auth).expect(200)).body.map(
    (n: { type: string }) => n.type,
  ) as string[];

describe('N-BOOK online booking by a guest', () => {
  it('N-BOOK-00/01/02: code e-mail, client confirmation with manage + calendar link, salon e-mails to owner, manager and the specialist', async () => {
    const { appointmentId } = await bookOnline(ctx, salon, at(day, 10));
    // The code e-mail is sent at once (not via the queue), from the salon, replies to the salon.
    const code = ctx.mail.allTo(CLIENT.email)[0]!;
    expect(code.subject).toBe('Kod potwierdzenia rezerwacji');
    expect(code.senderName).toBe('Barber Centrum');
    expect(code.replyTo).toBe(SALON_EMAIL);

    const queued = await outboxRows(ctx, appointmentId);
    expect(queued.map((r) => `${r.type}:${r.status}`).sort()).toEqual([
      'client_confirmation:pending',
      'client_reminder:pending',
      'client_reminder_days:pending',
      'salon_new_booking:pending',
    ]);
    await drainNow(ctx, 12);

    const confirmation = ctx.mail
      .allTo(CLIENT.email)
      .find((m) => m.subject.startsWith('Wizyta potwierdzona'))!;
    expect(confirmation.lang).toBe('pl');
    expect(confirmation.outgoing.from).toContain('Barber Centrum');
    expect(confirmation.replyTo).toBe(SALON_EMAIL);
    // Local Warsaw time in the text, not UTC.
    expect(confirmation.text).toMatch(/10:00/);
    expect(confirmation.text).toMatch(/https?:\/\/\S+\/pl\/m\/[A-Za-z0-9_-]+/);
    expect(confirmation.text).toMatch(/\/v1\/public\/appointments\/[A-Za-z0-9_-]+\/calendar\.ics/);

    for (const email of ['owner@example.com', 'manager@example.com', 'kasia@example.com']) {
      const salonMail = ctx.mail.lastTo(email)!;
      expect(salonMail.subject).toMatch(/^Nowa rezerwacja online/);
      expect(salonMail.text).toContain('Anna Testowa');
      // Salon e-mails carry no client manage link.
      expect(salonMail.text).not.toMatch(/\/m\//);
    }
    // Kasia (specialist) has no "Widzi kontakty klientów": no phone in her copy.
    expect(ctx.mail.lastTo('kasia@example.com')!.text).not.toContain('600100200');
    expect(ctx.mail.lastTo('owner@example.com')!.text).toContain('+48600100200');
    // The client gets exactly one confirmation; the queue rows are done.
    expect(
      subjects(ctx, CLIENT.email).filter((s) => s.startsWith('Wizyta potwierdzona')),
    ).toHaveLength(1);
    const after = await outboxRows(ctx, appointmentId);
    expect(
      after.filter((r) => r.type.startsWith('client_reminder')).every((r) => r.status === 'sent'),
    ).toBe(true);
  });

  it('does not send a booking to a specialist who now belongs only to another salon', async () => {
    await bookOnline(ctx, salon, at(day, 10));
    await createOrgWithLocation(ctx, salon.kasia, 'Other');
    await ctx.prisma.membership.deleteMany({
      where: { userId: salon.kasia.userId, organizationId: salon.orgId },
    });
    ctx.mail.clear();
    await drainNow(ctx);
    expect(subjects(ctx, 'kasia@example.com')).toEqual([]);
    expect(subjects(ctx, 'owner@example.com')).toHaveLength(1);
  });

  it('sends the booking to the specialist whose manager role covers another location only', async () => {
    await bookOnline(ctx, salon, at(day, 10));
    // Kasia is a manager in the organization, but not of the location she works in.
    const membership = await ctx.prisma.membership.update({
      where: {
        userId_organizationId: { userId: salon.kasia.userId, organizationId: salon.orgId },
      },
      data: { role: 'manager' },
    });
    await ctx.prisma.membershipLocation.deleteMany({ where: { membershipId: membership.id } });
    ctx.mail.clear();
    await drainNow(ctx);
    for (const email of ['owner@example.com', 'manager@example.com', 'kasia@example.com'])
      expect(subjects(ctx, email), email).toHaveLength(1);
  });

  it('excludes a deactivated specialist even if their account is still linked', async () => {
    await bookOnline(ctx, salon, at(day, 10));
    await ctx.prisma.staffMember.update({ where: { id: salon.staffId }, data: { active: false } });
    ctx.mail.clear();
    await drainNow(ctx);
    expect(subjects(ctx, 'kasia@example.com')).toEqual([]);
  });

  it('keeps a slow delivery claimed when another worker polls after a minute', async () => {
    await bookInSalon(ctx, salon, at(day, 10));
    const outbox = ctx.app.get(OutboxService);
    const send = ctx.mail.send.bind(ctx.mail);
    let claimedBySecondWorker: number | undefined;
    const spy = vi.spyOn(ctx.mail, 'send').mockImplementationOnce(async (message, options) => {
      // Advance the lease by 61 seconds while the first send is still in flight.
      await ctx.prisma.$executeRaw`UPDATE notification_outbox
        SET locked_until = locked_until - interval '61 seconds' WHERE locked_until IS NOT NULL`;
      claimedBySecondWorker = await outbox.drain();
      return send(message, options);
    });
    try {
      await outbox.drain();
      expect(claimedBySecondWorker).toBe(0);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('retries the missing recipient even if a manager leaves between attempts', async () => {
    await bookOnline(ctx, salon, at(day, 10));
    ctx.mail.clear();
    const send = ctx.mail.send.bind(ctx.mail);
    const spy = vi.spyOn(ctx.mail, 'send').mockImplementation(async (message, options) => {
      if (message.to === 'kasia@example.com') throw new Error('Temporary outage');
      return send(message, options);
    });
    try {
      await ctx.app.get(OutboxService).drain();
    } finally {
      spy.mockRestore();
    }
    expect(subjects(ctx, 'kasia@example.com')).toEqual([]);
    await ctx.prisma.membership.deleteMany({
      where: { userId: salon.manager.userId, organizationId: salon.orgId },
    });
    await drainNow(ctx);
    for (const email of ['owner@example.com', 'manager@example.com', 'kasia@example.com'])
      expect(subjects(ctx, email), email).toHaveLength(1);
  });

  it('does not announce a new booking after the client has cancelled it', async () => {
    const { manageToken } = await bookOnline(ctx, salon, at(day, 10));
    ctx.mail.clear();
    await ctx.http().post(`/v1/public/appointments/${manageToken}/cancel`).send({}).expect(200);
    await drainNow(ctx);
    expect(subjects(ctx, 'owner@example.com')).toEqual(['Klient odwołał wizytę — Barber Centrum']);
  });

  it('skips queued visit emails after the customer is erased', async () => {
    const { appointmentId, manageToken } = await bookOnline(ctx, salon, at(day, 10));
    await ctx
      .http()
      .post(`/v1/public/appointments/${manageToken}/cancel`)
      .send({ reason: 'Private' })
      .expect(200);
    const { customer } = await ctx.prisma.appointment.findUniqueOrThrow({
      where: { id: appointmentId },
      include: { customer: true },
    });
    await ctx
      .http()
      .post(`/v1/organizations/${salon.orgId}/customers/${customer!.id}/anonymize`)
      .set(salon.owner.auth)
      .send({ version: customer!.version })
      .expect(200);
    ctx.mail.clear();
    await drainNow(ctx);
    for (const email of [
      CLIENT.email,
      'owner@example.com',
      'manager@example.com',
      'kasia@example.com',
    ])
      expect(subjects(ctx, email), email).toEqual([]);
  });

  it('N-FEED-01 / N-PUSH-01: in-app feed "appointment.booked" for owner, manager and the specialist; web push to their subscribed devices', async () => {
    for (const [user, endpoint] of [
      [salon.owner, 'https://fcm.googleapis.com/fcm/send/owner-device'],
      [salon.kasia, 'https://fcm.googleapis.com/fcm/send/kasia-device'],
    ] as const) {
      await ctx
        .http()
        .post('/v1/me/push-subscriptions')
        .set(user.auth)
        .send({ endpoint, keys: { p256dh: 'BPublicKeyForTests123', auth: 'AuthSecret123' } })
        .expect(204);
    }
    await bookOnline(ctx, salon, at(day, 10));
    expect(await feedTypes(salon.owner)).toEqual(['appointment.booked']);
    expect(await feedTypes(salon.manager)).toEqual(['appointment.booked']);
    expect(await feedTypes(salon.kasia)).toEqual(['appointment.booked']);
    await deliverPush(ctx);
    expect(ctx.push.sent.map((p) => p.endpoint).sort()).toEqual([
      'https://fcm.googleapis.com/fcm/send/kasia-device',
      'https://fcm.googleapis.com/fcm/send/owner-device',
    ]);
    const push = ctx.push.sent[0]!;
    expect(push.title).toBe('Nowa rezerwacja online');
    expect(push.url).toBe(`/pl/app/calendar?date=${day}`);
    // Lock screen: no phone, no e-mail.
    expect(push.body).not.toMatch(/600|@/);
    // Delivered once: a second worker cycle sends nothing more.
    await deliverPush(ctx);
    expect(ctx.push.sent).toHaveLength(2);
  });

  it('N-BOOK-04: the client moves the visit by the manage link → client_rescheduled + salon_client_rescheduled, feed, new reminders', async () => {
    const { appointmentId, manageToken } = await bookOnline(ctx, salon, at(day, 10));
    await drainNow(ctx, 12);
    ctx.mail.clear();
    await ctx
      .http()
      .post(`/v1/public/appointments/${manageToken}/reschedule`)
      .send({ start: at(day, 12) })
      .expect(200);
    await drainNow(ctx, 12);
    const moved = ctx.mail.allTo(CLIENT.email).filter((m) => m.subject.startsWith('Termin'));
    expect(moved.map((m) => m.subject)).toEqual(['Termin wizyty zmieniony — Barber Centrum']);
    expect(moved[0]!.text).toMatch(/12:00/);
    // The reminders due now are for the new time only (12:00), one per stage.
    const reminders = ctx.mail
      .allTo(CLIENT.email)
      .filter((m) => m.subject.startsWith('Przypomnienie'));
    expect(reminders).toHaveLength(2);
    for (const r of reminders) expect(r.text).toMatch(/12:00/);
    for (const email of ['owner@example.com', 'manager@example.com', 'kasia@example.com'])
      expect(ctx.mail.lastTo(email)!.subject).toMatch(/^Klient zmienił termin wizyty/);
    expect((await feedTypes(salon.kasia))[0]).toBe('appointment.rescheduled');
    // Reminders were already sent for 10:00 by drainNow above; the new 12:00 time has its own.
    const rows = await outboxRows(ctx, appointmentId);
    const keys = rows.filter((r) => r.type.startsWith('client_reminder')).map((r) => r.dedupeKey);
    expect(new Set(keys).size).toBe(4);
  });

  it('N-BOOK-05: the client cancels → client_cancelled (no manage link) + salon_client_cancelled with the reason; feed', async () => {
    const { manageToken } = await bookOnline(ctx, salon, at(day, 10));
    await drainNow(ctx);
    ctx.mail.clear();
    await ctx
      .http()
      .post(`/v1/public/appointments/${manageToken}/cancel`)
      .send({ reason: 'Choroba' })
      .expect(200);
    await drainNow(ctx);
    const cancelled = ctx.mail.lastTo(CLIENT.email)!;
    expect(cancelled.subject).toBe('Wizyta odwołana — Barber Centrum');
    expect(cancelled.text).not.toMatch(/\/m\//);
    const owner = ctx.mail.lastTo('owner@example.com')!;
    expect(owner.subject).toMatch(/^Klient odwołał wizytę/);
    expect(owner.text).toContain('Choroba');
    expect((await feedTypes(salon.owner))[0]).toBe('appointment.cancelled');
    // No reminder after the cancellation.
    expect(subjects(ctx, CLIENT.email).some((s) => s.startsWith('Przypomnienie'))).toBe(false);
  });

  it('N-BOOK-06: client language — the confirmation and reminders are in the language chosen at booking (uk, ru, en)', async () => {
    const expected = {
      uk: 'Візит підтверджено',
      ru: 'Запись подтверждена',
      en: 'Appointment confirmed',
    } as const;
    let hour = 9;
    for (const [locale, subject] of Object.entries(expected)) {
      const email = `client-${locale}@example.com`;
      await bookOnline(ctx, salon, at(day, hour++), { ...CLIENT, email, locale });
      await drainNow(ctx, 12);
      const confirmation = ctx.mail.allTo(email).find((m) => m.subject.startsWith(subject));
      expect(confirmation, `${locale}: ${subjects(ctx, email).join(' | ')}`).toBeDefined();
      expect(confirmation!.lang).toBe(locale);
      expect(confirmation!.text).toContain(`/${locale}/m/`);
    }
  });
});

describe('N-SAL visits changed by the salon', () => {
  it('N-SAL-01: the owner books in the cabinet → client confirmation; feed "appointment.created" to the specialist only (not to the owner who did it)', async () => {
    await bookInSalon(ctx, salon, at(day, 11), {
      name: 'Jan Nowak',
      phone: '+48600000002',
      email: 'jan@example.com',
      locale: 'en',
    });
    await drainNow(ctx, 12);
    expect(subjects(ctx, 'jan@example.com')).toContain('Appointment confirmed — Barber Centrum');
    expect(subjects(ctx, 'jan@example.com').filter((s) => s.startsWith('Reminder')).length).toBe(2);
    expect(await feedTypes(salon.kasia)).toEqual(['appointment.created']);
    expect(await feedTypes(salon.owner)).toEqual([]);
    expect(await feedTypes(salon.manager)).toEqual([]);
    // No salon e-mail for a visit the salon made itself.
    expect(ctx.mail.allTo('owner@example.com').filter((m) => /rezerwacja/.test(m.subject))).toEqual(
      [],
    );
  });

  it('skips only the initial confirmation for one manual visit, even on retry', async () => {
    const book = () =>
      ctx
        .http()
        .post(`${salon.base}/appointments`)
        .set(salon.owner.auth)
        .set('Idempotency-Key', 'manual-visit-no-confirmation')
        .send({
          serviceId: salon.serviceId,
          staffId: salon.staffId,
          start: at(day, 11),
          customer: { ...CLIENT, locale: 'en' },
          skipConfirmation: true,
        })
        .expect(201);
    const { body } = await book();
    expect((await book()).body.id).toBe(body.id);
    expect(body.status).toBe('confirmed');
    expect((await outboxRows(ctx, body.id)).map((row) => row.type).sort()).toEqual([
      'client_reminder',
      'client_reminder_days',
    ]);
    await drainNow(ctx);
    expect(subjects(ctx, CLIENT.email)).toEqual([
      expect.stringMatching(/^Reminder/),
      expect.stringMatching(/^Reminder/),
    ]);
    expect(await feedTypes(salon.kasia)).toEqual(['appointment.created']);

    const next = await bookInSalon(ctx, salon, at(day, 14), CLIENT);
    expect((await outboxRows(ctx, next.id)).map((row) => row.type)).toContain(
      'client_confirmation',
    );
  });

  it('checks the usual booking rights when skipping confirmation', async () => {
    const { orgId, locationId, kasia, manager, owner, staffId, otherStaffId, serviceId } = salon;
    const book = (actor: typeof owner, hour: number, staff = staffId, location = locationId) =>
      ctx
        .http()
        .post(`/v1/organizations/${orgId}/locations/${location}/appointments`)
        .set(actor.auth)
        .send({
          serviceId,
          staffId: staff,
          start: at(day, hour),
          customer: CLIENT,
          skipConfirmation: true,
        });
    const where = { userId_organizationId: { userId: kasia.userId, organizationId: orgId } };
    await ctx.prisma.membership.update({
      where,
      data: { locations: { create: { locationId } } },
    });
    await book(manager, 9).expect(201);
    await book(kasia, 10).expect(201);
    await book(kasia, 11, otherStaffId).expect(403);
    await ctx.prisma.membership.update({
      where,
      data: { permissionOverrides: { createOwnAppointments: false } },
    });
    await book(kasia, 11).expect(403);
    await ctx.prisma.membership.update({ where, data: { staffAccess: 'reception' } });
    await book(kasia, 11, otherStaffId).expect(201);

    const other = await ctx
      .http()
      .post(`/v1/organizations/${orgId}/locations`)
      .set(owner.auth)
      .send(LOCATION)
      .expect(201);
    await book(manager, 12, staffId, other.body.id).expect(404);
    const outsider = await signUp(ctx, 'elsewhere@example.com');
    await createOrgWithLocation(ctx, outsider, 'Elsewhere');
    await book(outsider, 12).expect(404);
    await ctx.prisma.membership.delete({ where });
    await book(kasia, 12).expect(404);
    expect(await ctx.prisma.appointment.count({ where: { locationId } })).toBe(3);
    expect(
      await ctx.prisma.notificationOutbox.count({ where: { type: 'client_confirmation' } }),
    ).toBe(0);
  });

  it('N-SAL-01b: a client without an e-mail → no e-mail, the queued rows are skipped', async () => {
    const { id } = await bookInSalon(ctx, salon, at(day, 11), {
      name: 'Bez Maila',
      phone: '+48600000009',
    });
    await drainNow(ctx);
    const rows = await outboxRows(ctx, id);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.status === 'skipped')).toBe(true);
  });

  it('N-SAL-02: two quick salon moves → one "visit changed" e-mail from the first to the last time; a move back → none', async () => {
    const visit = await bookInSalon(ctx, salon, at(day, 11));
    await drainNow(ctx);
    ctx.mail.clear();
    const move = (version: number, hh: number) =>
      ctx
        .http()
        .post(`${salon.base}/appointments/${visit.id}/reschedule`)
        .set(salon.owner.auth)
        .send({ version, start: at(day, hh), allowOutsideHours: true })
        .expect(200);
    const first = await move(visit.version, 13);
    const second = await move(first.body.version, 14);
    await drainNow(ctx);
    const changed = ctx.mail.allTo('jan@example.com').filter((m) => m.subject.includes('zmien'));
    expect(changed).toHaveLength(1);
    expect(changed[0]!.text).toMatch(/11:00[\s\S]*→[\s\S]*14:00/);
    expect(changed[0]!.text).not.toMatch(/13:00/);
    expect((await feedTypes(salon.kasia))[0]).toBe('appointment.rescheduled');

    // Moved away and back before the worker ran: the client hears nothing.
    ctx.mail.clear();
    const third = await move(second.body.version, 16);
    await move(third.body.version, 14);
    await drainNow(ctx);
    expect(ctx.mail.allTo('jan@example.com').filter((m) => m.subject.includes('zmien'))).toEqual(
      [],
    );
  });

  it('N-SAL-03: the salon cancels with a reason → client_cancelled with the reason; pending reminders are skipped', async () => {
    const visit = await bookInSalon(ctx, salon, at(day, 11));
    await ctx
      .http()
      .post(`${salon.base}/appointments/${visit.id}/cancel`)
      .set(salon.owner.auth)
      .send({ version: visit.version, reason: 'Choroba mistrza' })
      .expect(200);
    await drainNow(ctx);
    const mails = ctx.mail.allTo('jan@example.com');
    expect(mails.map((m) => m.subject)).toEqual(['Wizyta odwołana — Barber Centrum']);
    expect(mails[0]!.text).toContain('Choroba mistrza');
    const reminders = (await outboxRows(ctx, visit.id)).filter((r) =>
      r.type.startsWith('client_reminder'),
    );
    expect(reminders.map((r) => r.status)).toEqual(['skipped', 'skipped']);
    expect((await feedTypes(salon.kasia))[0]).toBe('appointment.cancelled');
  });

  it('N-SAL-05: a move to another specialist tells both specialists in the feed', async () => {
    const ola = await ctx.http().get(`${salon.base}/staff`).set(salon.owner.auth).expect(200);
    expect(ola.body.length).toBe(2);
    const visit = await bookInSalon(ctx, salon, at(day, 11));
    // Give Ola an account too.
    const olaUser = await signUp(ctx, 'ola@example.com', 'Ola');
    await ctx.prisma.membership.create({
      data: { userId: olaUser.userId, organizationId: salon.orgId, role: 'staff' },
    });
    await ctx.prisma.staffMember.update({
      where: { id: salon.otherStaffId },
      data: { userId: olaUser.userId },
    });
    await ctx
      .http()
      .post(`${salon.base}/appointments/${visit.id}/reschedule`)
      .set(salon.owner.auth)
      .send({
        version: visit.version,
        start: at(day, 11),
        staffId: salon.otherStaffId,
        allowOutsideHours: true,
      })
      .expect(200);
    expect((await feedTypes(salon.kasia))[0]).toBe('appointment.rescheduled');
    expect(await feedTypes(olaUser)).toEqual(['appointment.rescheduled']);
  });

  it('N-APR: a visit that needs the salon’s approval → "waiting" to the client and "please confirm" to the salon; the confirmation and reminders follow the approval only', async () => {
    const { appointmentId } = await bookOnline(ctx, salon, at(day, 10));
    // As the cancellation guard does for a marked client: the same online visit, awaiting approval.
    await ctx.prisma.notificationOutbox.deleteMany({});
    const visit = await ctx.prisma.appointment.update({
      where: { id: appointmentId },
      data: { approvalRequestedAt: new Date() },
    });
    for (const type of ['client_awaiting_approval', 'salon_approval_needed'])
      await ctx.prisma.notificationOutbox.create({
        data: {
          type,
          payload: { appointmentId, version: visit.version },
          dedupeKey: `${type}:${appointmentId}:${visit.version}`,
        },
      });
    await ctx.prisma.$transaction((tx) =>
      ctx.app.get(OutboxService).enqueueReminder(tx, { id: appointmentId }),
    );
    ctx.mail.clear();
    await drainNow(ctx, 12);
    expect(subjects(ctx, CLIENT.email)).toEqual([
      'Rezerwacja czeka na potwierdzenie salonu — Barber Centrum',
    ]);
    expect(ctx.mail.lastTo('owner@example.com')!.subject).toMatch(/potwierdz/i);
    const approved = await ctx
      .http()
      .post(`${salon.base}/appointments/${appointmentId}/approve`)
      .set(salon.owner.auth)
      .send({ version: visit.version })
      .expect(200);
    expect(approved.body.status).toBe('confirmed');
    await drainNow(ctx, 12);
    const after = subjects(ctx, CLIENT.email);
    expect(after.filter((s) => s.startsWith('Wizyta potwierdzona'))).toHaveLength(1);
    expect(after.filter((s) => s.startsWith('Przypomnienie'))).toHaveLength(2);
  });
});
