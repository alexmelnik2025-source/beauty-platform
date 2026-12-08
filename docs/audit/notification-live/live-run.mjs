// Live run of every notification event against the local API (port 4201) with real SMTP to
// the local sink (port 1201). Test data only (example.invalid). Writes evidence JSON.
import { writeFileSync } from 'node:fs';
import { http, must, sql, mails, waitMail, outboxFor, makeDue, sleep } from './lib.mjs';

const RUN = Date.now().toString(36);
const D = (n) => `${n}.${RUN}@example.invalid`;
const OWNER = D('owner');
const MASTER = D('master');
const CLIENT = D('client');
const CLIENT2 = D('client2');
const PASSWORD = 'correct-horse-battery';
const TZ = 'Europe/Warsaw';
const results = [];
const evidence = (id, event, data) => {
  results.push({ id, event, ...data });
  console.log(`[${id}] ${event}:`, JSON.stringify(data).slice(0, 400));
};

function localDay(daysAhead) {
  const d = new Date(Date.now() + daysAhead * 86_400_000);
  return new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(d);
}
/** ISO instant of local `date` hh:mm in Warsaw. */
function warsaw(date, hh, mm = 0) {
  // Try both offsets; pick the one that formats back to the same local time.
  for (const off of ['+01:00', '+02:00']) {
    const iso = `${date}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00${off}`;
    const back = new Intl.DateTimeFormat('sv-SE', {
      timeZone: TZ,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(iso));
    if (back === `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`)
      return new Date(iso).toISOString();
  }
  throw new Error('no such local time');
}

const codeIn = (text) =>
  (text.match(/(?:Kod|Код|Code)[^:\n]*:\s*(\S+)/) ?? text.match(/\b(\d{6})\b/))?.[1];
const pickMail = (to, subjectPart, from) =>
  waitMail((m) => m.to.includes(to) && (!subjectPart || m.subject.includes(subjectPart)), from);
const summarize = (list) =>
  list.map((m) => ({
    to: m.to,
    from: m.from,
    replyTo: m.replyTo,
    subject: m.subject,
    lang: m.lang,
    messageId: m.messageId,
  }));

// ── E-ACC-1: owner registration → verification email ───────────────
let mark = mails().length;
await must(
  'POST',
  '/auth/register',
  { email: OWNER, password: PASSWORD, name: 'Audit Owner' },
  {},
  202,
);
let got = await pickMail(OWNER, '', mark);
evidence('N-ACC-01', 'verify_email (register)', {
  delivered: summarize(got),
  link: got[0]?.text.match(/https?:\/\/\S+/)?.[0]?.replace(/token=[^&\s]+/, 'token=…'),
});
await must('POST', '/auth/verify-email', { token: codeIn(got[0].text) }, {}, 200);
const login = await must('POST', '/auth/login', { email: OWNER, password: PASSWORD });
const auth = { Authorization: `Bearer ${login.accessToken}` };

// ── Salon set-up ────────────────────────────────────────────────────
const org = await must('POST', '/organizations', { name: `Audit Salon ${RUN}` }, auth, 201);
const loc = await must(
  'POST',
  `/organizations/${org.id}/locations`,
  {
    name: `Audit Salon ${RUN}`,
    addressLine: 'ul. Testowa 1',
    city: 'Warszawa',
    postalCode: '00-001',
  },
  auth,
  201,
);
const base = `/organizations/${org.id}/locations/${loc.id}`;
const service = await must(
  'POST',
  `${base}/services`,
  { name: 'Strzyżenie', durationMinutes: 30, priceGrosze: 8000 },
  auth,
  201,
);
const staff = await must(
  'POST',
  `${base}/staff`,
  { displayName: 'Mistrz Audyt', serviceIds: [service.id] },
  auth,
  201,
);
await must(
  'PUT',
  `${base}/staff/${staff.id}/working-hours`,
  {
    days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      weekday,
      intervals: [{ start: '08:00', end: '20:00' }],
    })),
  },
  auth,
);
let current = await must('GET', base, undefined, auth);
await must(
  'PATCH',
  base,
  {
    version: current.version,
    onlineBookingEnabled: true,
    email: D('salon'),
    bookingTerms: '# Regulamin\n\nTest.',
    privacyPolicy: '# Polityka\n\nTest.',
  },
  auth,
);

// ── Invitation of the master (salon e-mail) ───────────────────────
mark = mails().length;
await must(
  'POST',
  `/organizations/${org.id}/invitations`,
  { email: MASTER, role: 'staff', locationIds: [loc.id], staffMemberId: staff.id, locale: 'uk' },
  auth,
  201,
);
got = await pickMail(MASTER, '', mark);
evidence('N-ACC-04', 'invitation', {
  delivered: summarize(got),
  link: got[0]?.text.match(/https?:\/\/\S+/)?.[0]?.replace(/invite\/\S+/, 'invite/…'),
});
const inviteToken = got[0].text.match(/invite\/(\S+)/)[1];
// Staff sign-in code (business app) → account created via the invitation.
mark = mails().length;
await must('POST', '/auth/code', { email: MASTER, locale: 'uk' }, {}, 202);
got = await pickMail(MASTER, '', mark);
evidence('N-ACC-05', 'staff sign-in code (business app)', { delivered: summarize(got) });
const staffLogin = await must('POST', '/auth/code/verify', {
  email: MASTER,
  code: codeIn(got[0].text),
});
const masterAuth = { Authorization: `Bearer ${staffLogin.accessToken}` };
await http('POST', `/invitations/${inviteToken}/accept`, {}, masterAuth);
const membership = sql(
  `SELECT m.status, s.user_id IS NOT NULL FROM membership m JOIN app_user u ON u.id = m.user_id LEFT JOIN staff_member s ON s.user_id = u.id WHERE u.email = '${MASTER}'`,
);
evidence('N-ACC-04b', 'invitation accepted', { membership });

// ── Password reset ─────────────────────────────────────────────────
mark = mails().length;
await must('POST', '/auth/forgot-password', { email: OWNER }, {}, 202).catch(async () =>
  must('POST', '/auth/forgot-password', { email: OWNER }),
);
got = await pickMail(OWNER, '', mark);
evidence('N-ACC-02', 'reset_password', {
  delivered: summarize(got),
  link: got[0]?.text.match(/https?:\/\/\S+/)?.[0]?.replace(/token=[^&\s]+/, 'token=…'),
});

// ── Client app sign-in code ───────────────────────────────────────
mark = mails().length;
await must('POST', '/client/auth/code', { email: CLIENT2, locale: 'ru' }, {}, 202);
got = await pickMail(CLIENT2, '', mark);
evidence('N-ACC-03', 'client app sign-in code', { delivered: summarize(got) });

// ── Online booking (guest) ────────────────────────────────────────
const day = localDay(4);
async function bookOnline(hh, email = CLIENT, extra = {}) {
  const hold = await must(
    'POST',
    `/public/locations/${loc.slug}/holds`,
    { serviceId: service.id, staffId: staff.id, start: warsaw(day, hh) },
    {},
    201,
  );
  const m0 = mails().length;
  await must(
    'POST',
    `/public/holds/${hold.holdId}/code`,
    {
      holdToken: hold.holdToken,
      name: 'Jan Testowy',
      phone: '+48 600 100 200',
      email,
      locale: 'pl',
      acceptTerms: true,
      ...extra,
    },
    {},
    202,
  );
  const codeMail = await pickMail(email, '', m0);
  const confirmed = await must('POST', `/public/holds/${hold.holdId}/confirm`, {
    holdToken: hold.holdToken,
    code: codeIn(codeMail[0].text),
  });
  return { hold, codeMail, confirmed };
}
mark = mails().length;
const b1 = await bookOnline(10, CLIENT, { marketingConsent: true });
evidence('N-BOOK-00', 'booking verification code (public page)', {
  delivered: summarize(b1.codeMail),
});
const appt1 = b1.confirmed.appointment?.id ?? b1.confirmed.id ?? b1.confirmed.appointmentId;
await sleep(2500);
got = await pickMail(CLIENT, 'potwierdzona', mark);
const salonGot = await pickMail(OWNER, '', mark);
const masterGot = await pickMail(MASTER, '', mark);
evidence('N-BOOK-01', 'client_confirmation (online)', {
  delivered: summarize(got),
  hasManage: /\/m\/\S+/.test(got[0]?.text ?? ''),
  hasIcs: /calendar\.ics/.test(got[0]?.text ?? ''),
  when: got[0]?.text.match(/(Termin|Kiedy)[^\n]*/)?.[0],
});
evidence('N-BOOK-02', 'salon_new_booking (owner + master)', {
  owner: summarize(salonGot),
  master: summarize(masterGot),
});
const apptId = sql(
  `SELECT id FROM appointment WHERE location_id = '${loc.id}' AND status = 'confirmed' ORDER BY created_at LIMIT 1`,
)[0][0];
evidence('N-BOOK-03', 'outbox rows after online booking', { outbox: outboxFor(apptId) });
const feed = await must('GET', '/me/notifications', undefined, auth);
const feedMaster = await must('GET', '/me/notifications', undefined, masterAuth);
evidence('N-FEED-01', 'in-app feed appointment.booked', {
  owner: feed.map?.((n) => n.type) ?? feed,
  master: feedMaster.map?.((n) => n.type) ?? feedMaster,
});
const manage = b1.confirmed.manageToken;

// ── Client reschedules by the manage link ─────────────────────────
mark = mails().length;
await must('POST', `/public/appointments/${manage}/reschedule`, { start: warsaw(day, 12) });
await sleep(2500);
got = await pickMail(CLIENT, '', mark);
const salonResched = await pickMail(OWNER, '', mark);
evidence('N-BOOK-04', 'client_rescheduled + salon_client_rescheduled (by client link)', {
  client: summarize(got),
  salon: summarize(salonResched),
  outbox: outboxFor(apptId).filter(
    (r) => r.type.includes('resched') || r.type.includes('reminder'),
  ),
});

// ── Reminders for that visit: make them due → exactly the current ones are sent ─────
mark = mails().length;
makeDue(`payload->>'appointmentId' = '${apptId}' AND type LIKE 'client_reminder%'`);
await sleep(3500);
got = await waitMail(
  (m) => m.to.includes(CLIENT) && /Przypomnienie|przypomnienie/.test(m.subject),
  mark,
  6000,
);
evidence('N-REM-01', 'reminders after a client move (old time must be skipped)', {
  delivered: summarize(got),
  outbox: outboxFor(apptId).filter((r) => r.type.startsWith('client_reminder')),
});

// ── Client cancels by the manage link ───────────────────────────
mark = mails().length;
await must('POST', `/public/appointments/${manage}/cancel`, { reason: 'Test' });
await sleep(2500);
got = await pickMail(CLIENT, '', mark);
const salonCancel = await pickMail(OWNER, '', mark);
evidence('N-BOOK-05', 'client_cancelled + salon_client_cancelled (by client link)', {
  client: summarize(got),
  salon: summarize(salonCancel),
});

// ── Second online visit: cancelled before reminders → none sent ─────────────
const b2 = await bookOnline(15, CLIENT);
await sleep(2500);
const appt2 = sql(
  `SELECT id FROM appointment WHERE location_id = '${loc.id}' AND status = 'confirmed' ORDER BY created_at DESC LIMIT 1`,
)[0][0];
await must('POST', `/public/appointments/${b2.confirmed.manageToken}/cancel`, {});
await sleep(2500);
mark = mails().length;
makeDue(`payload->>'appointmentId' = '${appt2}'`);
await sleep(3500);
got = mails()
  .slice(mark)
  .filter((m) => m.to.includes(CLIENT));
evidence('N-REM-02', 'reminders of a cancelled visit', {
  deliveredAfterCancel: summarize(got),
  outbox: outboxFor(appt2).filter((r) => r.type.startsWith('client_reminder')),
});

// ── Salon creates / moves / cancels a visit (cabinet) ─────────────────────
mark = mails().length;
const created = await must(
  'POST',
  `${base}/appointments`,
  {
    serviceId: service.id,
    staffId: staff.id,
    start: warsaw(localDay(5), 11),
    allowOutsideHours: true,
    customer: { name: 'Ewa Testowa', phone: '+48600000003', email: D('walkin'), locale: 'en' },
  },
  auth,
  201,
);
await sleep(2500);
got = await pickMail(D('walkin'), '', mark);
const masterFeed = await must('GET', '/me/notifications', undefined, masterAuth);
evidence('N-SAL-01', 'client_confirmation (salon created, client locale en)', {
  delivered: summarize(got),
  masterFeedTop: masterFeed[0]?.type,
  when: got[0]?.text.match(/When[^\n]*/)?.[0],
});
mark = mails().length;
const moved1 = await must(
  'POST',
  `${base}/appointments/${created.id}/reschedule`,
  { version: created.version, start: warsaw(localDay(5), 13), allowOutsideHours: true },
  auth,
);
const moved2 = await must(
  'POST',
  `${base}/appointments/${created.id}/reschedule`,
  { version: moved1.version, start: warsaw(localDay(5), 14), allowOutsideHours: true },
  auth,
);
await sleep(4500);
got = mails()
  .slice(mark)
  .filter((m) => m.to.includes(D('walkin')));
evidence('N-SAL-02', 'client_changed (two quick salon moves → one email)', {
  delivered: summarize(got),
  text: got[0]?.text.split('\n').slice(0, 6),
  outbox: outboxFor(created.id).filter((r) => r.type === 'client_changed'),
});
mark = mails().length;
await must(
  'POST',
  `${base}/appointments/${created.id}/cancel`,
  { version: moved2.version, reason: 'Choroba mistrza' },
  auth,
);
await sleep(2500);
got = await pickMail(D('walkin'), '', mark);
evidence('N-SAL-03', 'client_cancelled (salon, with reason)', {
  delivered: summarize(got),
  reasonShown: /Choroba mistrza/.test(got[0]?.text ?? ''),
});
makeDue(`payload->>'appointmentId' = '${created.id}'`);
await sleep(3000);
evidence('N-SAL-04', 'reminders after salon cancel', {
  outbox: outboxFor(created.id).filter((r) => r.type.startsWith('client_reminder')),
  delivered: summarize(
    mails()
      .slice(mark)
      .filter((m) => /Reminder/.test(m.subject)),
  ),
});

// ── Waiting list: day fully blocked → join → block removed → "a time is free" ─────
const wday = localDay(6);
const block = await must(
  'POST',
  `${base}/time-blocks`,
  { staffId: null, start: warsaw(wday, 6), end: warsaw(wday, 22), reason: 'audit' },
  auth,
  201,
);
mark = mails().length;
const joinBody = {
  serviceId: service.id,
  date: wday,
  name: 'Lista Testowa',
  email: D('wait'),
  locale: 'pl',
  acceptTerms: true,
};
const joined = await http('POST', `/public/locations/${loc.slug}/waitlist`, joinBody);
got = await pickMail(D('wait'), '', mark);
evidence('N-WAIT-01', 'waitlist_joined', {
  status: joined.status,
  delivered: summarize(got),
  link: got[0]?.text.match(/https?:\/\/\S+\/w\/\S+/)?.[0]?.replace(/\/w\/\S+/, '/w/…'),
});
mark = mails().length;
await must('DELETE', `${base}/time-blocks/${block.id}`, undefined, auth).catch((e) =>
  console.log('delete block', e.message),
);
got = await waitMail((m) => m.to.includes(D('wait')), mark, 75000);
evidence('N-WAIT-02', 'waitlist_free (salon holds nothing; worker every 60 s)', {
  delivered: summarize(got),
  bookLink: got[0]?.text.match(/https?:\/\/\S+\/b\/\S+/)?.[0],
});

writeFileSync(
  new URL('./evidence.json', import.meta.url),
  JSON.stringify({ run: RUN, org: org.id, location: loc.id, slug: loc.slug, results }, null, 2),
);
console.log('DONE', results.length);
