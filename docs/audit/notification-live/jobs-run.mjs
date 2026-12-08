// Live run of the scheduled (background) notification jobs. The jobs' `run()` is called from a
// separate Nest application context (timers off); the running API's outbox worker then sends
// via SMTP to the local sink. Uses the salon created by live-run.mjs (evidence.json).
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { must, sql, mails, waitMail, sleep } from './lib.mjs';

const API_DIR = process.env.API_DIR ?? new URL('../../../apps/api/', import.meta.url).pathname;
const require = createRequire(API_DIR + 'package.json');
process.chdir(API_DIR);
process.loadEnvFile('.env');
process.env.OUTBOX_POLL_MS = '0';
require('reflect-metadata');
const { NestFactory } = require('@nestjs/core');
const { AppModule } = require('./dist/app.module.js');
const { ReviewRequestService } = require('./dist/reviews/review-request.service.js');
const { RebookReminderService } = require('./dist/booking/rebook-reminder.service.js');
const { birthdayMail } = require('./dist/booking/rebook-reminder-campaigns.js');
const { MailService } = require('./dist/mail/mail.service.js');
const { PrismaService } = require('./dist/prisma/prisma.service.js');

const ev = JSON.parse(readFileSync(new URL('./evidence.json', import.meta.url)));
const RUN = ev.run;
const CLIENT = `client.${RUN}@example.invalid`;
const OWNER = `owner.${RUN}@example.invalid`;
const results = [];
const evidence = (id, event, data) => {
  results.push({ id, event, ...data });
  console.log(`[${id}] ${event}:`, JSON.stringify(data).slice(0, 600));
};
const summarize = (list) =>
  list.map((m) => ({ to: m.to, from: m.from, subject: m.subject, lang: m.lang }));

const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
const login = await must('POST', '/auth/login', {
  email: OWNER,
  password: 'correct-horse-battery',
});
const auth = { Authorization: `Bearer ${login.accessToken}` };
const base = `/organizations/${ev.org}/locations/${ev.location}`;

// A visit of the client (marketing consent given at booking) that took place 3 hours ago.
const [[visitId, customerId]] = sql(
  `SELECT a.id, a.customer_id FROM appointment a JOIN customer c ON c.id = a.customer_id WHERE c.email = '${CLIENT}' ORDER BY a.created_at LIMIT 1`,
);
sql(
  `UPDATE appointment SET status = 'completed', start_at = now() - interval '210 minutes', end_at = now() - interval '180 minutes' WHERE id = '${visitId}'`,
);
// No later visit of this client (they would block "time for your next visit").
sql(
  `UPDATE appointment SET start_at = now() - interval '400 days', end_at = now() - interval '400 days' + interval '30 minutes' WHERE customer_id = '${customerId}' AND id <> '${visitId}'`,
);

// ── "How was it?" ───────────────────────────────────────────────
await must('PUT', `${base}/review-settings`, { version: 0, enabled: true, requestHours: 2 }, auth);
let mark = mails().length;
const queuedReview = await app.get(ReviewRequestService).run();
let got = await waitMail((m) => m.to.includes(CLIENT), mark, 10000);
evidence('N-MKT-01', 'review_request ("jak było?")', {
  queued: queuedReview,
  delivered: summarize(got),
  link: got[0]?.text.match(/https?:\/\/\S+#review/)?.[0]?.replace(/\/m\/[^#]+/, '/m/…'),
  rerunQueued: await app.get(ReviewRequestService).run(),
});

// ── "Time for your next visit" (rebook) ───────────────────────────
let loc = await must('GET', base, undefined, auth);
await must(
  'PATCH',
  base,
  { version: loc.version, rebookReminderDays: 7, winbackEnabled: true, winbackDays: 14 },
  auth,
);
sql(
  `UPDATE appointment SET start_at = now() - interval '8 days 30 minutes', end_at = now() - interval '8 days' WHERE id = '${visitId}'`,
);
mark = mails().length;
const rebook = app.get(RebookReminderService);
const queuedRebook = await rebook.run();
got = await waitMail((m) => m.to.includes(CLIENT), mark, 10000);
evidence('N-MKT-02', 'rebook_reminder', {
  queued: queuedRebook,
  delivered: summarize(got),
  hasUnsubscribe: /\/u\//.test(got[0]?.text ?? ''),
  rerunQueued: await rebook.run(),
});

// ── Win-back follow-up: 14 days after the rebook email was sent ─────────────────
sql(
  `UPDATE notification_outbox SET sent_at = now() - interval '15 days' WHERE dedupe_key = 'rebook_reminder:${visitId}'`,
);
mark = mails().length;
const queuedWinback = await rebook.run();
got = await waitMail((m) => m.to.includes(CLIENT), mark, 10000);
evidence('N-MKT-03', 'rebook_follow_up (win-back)', {
  queued: queuedWinback,
  delivered: summarize(got),
});

// ── Unsubscribe link → no more marketing ─────────────────────────────
const unsub = got[0]?.text.match(/\/u\/(\S+)/)?.[1];
if (unsub) {
  const r = await fetch(`http://127.0.0.1:4201/v1/public/unsubscribe`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: decodeURIComponent(unsub) }),
  });
  const afterQueued = await rebook.run();
  evidence('N-MKT-04', 'unsubscribe link (POST)', {
    status: r.status,
    afterQueued,
    consent: sql(
      `SELECT granted, version FROM consent_record WHERE customer_id = '${customerId}' AND type = 'marketing' ORDER BY created_at`,
    ),
  });
}

// ── Birthday: queued only 09:00–12:00 Warsaw and rendered only in the same window ─────────────
loc = await must('GET', base, undefined, auth);
await must('PATCH', base, { version: loc.version, birthdayEnabled: true }, auth);
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(new Date());
sql(`UPDATE customer SET birthday = '${today.slice(5)}' WHERE id = '${customerId}'`);
sql(
  `INSERT INTO consent_record (id, customer_id, type, version, granted) VALUES (gen_random_uuid(), '${customerId}', 'marketing', 'audit', true)`,
);
const tenOclock = new Date(`${today}T10:00:00+01:00`);
const queuedBirthday = await rebook.run(tenOclock);
const birthdayRow = sql(
  `SELECT status, payload->>'date' FROM notification_outbox WHERE type = 'customer_birthday' AND payload->>'customerId' = '${customerId}'`,
);
await sleep(3000);
const afterWorker = sql(
  `SELECT status FROM notification_outbox WHERE type = 'customer_birthday' AND payload->>'customerId' = '${customerId}'`,
);
// Render as the worker would at 10:00 and deliver through the same SMTP transport.
const prisma = app.get(PrismaService);
const payload = JSON.parse(
  sql(
    `SELECT payload FROM notification_outbox WHERE type = 'customer_birthday' AND payload->>'customerId' = '${customerId}'`,
  )[0][0],
);
const config = {
  APP_WEB_URL: process.env.APP_WEB_URL,
  JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET,
};
const rendered = await birthdayMail(prisma, config, payload, tenOclock);
mark = mails().length;
if (rendered) for (const m of rendered) await app.get(MailService).send(m);
got = await waitMail((m) => m.to.includes(CLIENT), mark, 5000);
evidence('N-MKT-05', 'customer_birthday', {
  queuedAt10: queuedBirthday,
  row: birthdayRow,
  workerAtNightStatus: afterWorker,
  renderedAt10: rendered ? 'yes' : 'null (no coupon: loyalty maxDiscountPercent not set)',
  delivered: summarize(got),
});

writeFileSync(new URL('./evidence-jobs.json', import.meta.url), JSON.stringify(results, null, 2));
await app.close();
console.log('DONE');
