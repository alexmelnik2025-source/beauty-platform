import { expect, it } from 'vitest';
import { directionsLink, renderAppointmentEmail } from '../src/booking/booking-templates';
import { textToHtml } from '../src/mail/compose';
import { renderReviewRequestEmail } from '../src/reviews/review-request';

const web = 'https://booking.example.org';
const visit = {
  salonName: 'Studio',
  address: 'Rynek 1',
  serviceName: 'Cut',
  staffName: 'Ola',
  when: '10:00',
  price: '50 PLN',
  customerName: 'Anna <B> & https://profile.example.org',
  customerPhone: '+48600100200',
};

it('prints the name and a multiline reason as text in the salon email', () => {
  const { text } = renderAppointmentEmail('salon_client_cancelled', 'en', {
    ...visit,
    reason: 'Travel <i>plans</i>\nhttps://notes.example.org',
  });
  const html = textToHtml(text, 'en', [], [], web);
  expect(html).toContain('Anna &lt;B&gt; &amp; https://profile.example.org');
  expect(html).toContain('Travel &lt;i&gt;plans&lt;/i&gt;<br>https://notes.example.org');
  expect(html).not.toContain('<a ');
});

it('links the review request but keeps a URL in the staff name literal', () => {
  const link = web + '/en/m/visit#review';
  const { text } = renderReviewRequestEmail('en', {
    ...visit,
    staffName: 'Ola https://booking.example.org.pl',
    link,
  });
  const html = textToHtml(text, 'en', [], [], web);
  expect(html).toContain('Ola https://booking.example.org.pl');
  expect(html).toContain(`href="${link}"`);
  expect(html.match(/<a /g)).toHaveLength(1);
});

it('keeps reminder buttons, calendar and directions clickable and escapes their query strings once', () => {
  const calendarLink = web + '/v1/public/appointments/visit/calendar.ics';
  const { text, actions } = renderAppointmentEmail('client_reminder', 'en', {
    ...visit,
    calendarLink,
    manageLink: web + '/en/m/visit',
    reminderStart: '2027-01-01T10:00:00Z',
  });
  const html = textToHtml(text, 'en', actions, [], web);
  for (const url of [
    ...actions.map((a) => a.url),
    calendarLink,
    directionsLink(visit.salonName, visit.address),
  ]) {
    expect(html).toContain(`href="${url.replaceAll('&', '&amp;')}"`);
  }
  expect(html.match(/<a /g)).toHaveLength(5);
});

it.each([
  'https://inpost.pl/sledzenie-przesylek?number=123',
  'https://tracktrace.dpd.com.pl/parcelDetails?p1=123',
])('keeps parcel tracking clickable: %s', (url) => {
  const html = textToHtml('https://studio.example.org\nShipped\n' + url, 'en', [], [], web);
  expect(html).toContain(`href="${url}"`);
  expect(html.match(/<a /g)).toHaveLength(1);
});

it('matches the configured origin including its port and preserves an inline booking query', () => {
  const site = 'http://localhost:3000';
  const address = site + '/en/b/studio?service=cut&staff=ola';
  const text = 'Name: http://localhost:4000/\nBook: ' + address;
  const html = textToHtml(text, 'en', [], [], site);
  expect(html).toContain('Name: http://localhost:4000/');
  expect(html).toContain('href="http://localhost:3000/en/b/studio?service=cut&amp;staff=ola"');
  expect(textToHtml(text)).not.toContain('<a ');
});
