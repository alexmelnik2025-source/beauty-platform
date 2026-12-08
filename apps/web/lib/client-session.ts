/**
 * Phone check 08.12 (W7): the client signed in or out on this page (code sign-in on "Moje wizyty",
 * a booking confirmed with the e-mail code, "To nie ja", "Wyloguj"). The client menu listens and
 * asks the server again, so "Zaloguj się" turns into "Moje wizyty" without reloading the page.
 */
export const CLIENT_SESSION_EVENT = 'beauty:client-session';

export function announceClientSession(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CLIENT_SESSION_EVENT));
}
