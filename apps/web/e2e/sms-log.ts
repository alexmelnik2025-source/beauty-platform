import { createHash } from 'node:crypto';
import { waitForEmail } from './mailpit';

/** SMS_TRANSPORT=log delivers a simulated booking SMS to a per-phone local Mailpit inbox. */
export async function waitForSmsCode(phone: string, timeoutMs = 20_000): Promise<string> {
  const inbox = createHash('sha256').update(phone).digest('hex') + '@sms.invalid';
  const { text } = await waitForEmail(inbox, /^Booking SMS$/, timeoutMs);
  const code = text.match(/^(\d{6})\b/)?.[1];
  if (!code) throw new Error('Missing booking code in simulated SMS');
  return code;
}
