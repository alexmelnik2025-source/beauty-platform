import { describe, expect, it, vi } from 'vitest';
import { bookingUrl } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import { shareMessage, shareSalon, visitShareMessage } from '../src/share';

const url = bookingUrl('https://app.example.com/', 'pl', 'gestalt-barbershop');
const content = shareMessage(DICTIONARIES.pl.salon.shareText, 'GESTALT BARBERSHOP', url);

describe('recommending a salon (task 151)', () => {
  it('sends the salon’s booking link with its name', () => {
    expect(url).toBe('https://app.example.com/pl/b/gestalt-barbershop');
    expect(content).toEqual({
      message:
        'GESTALT BARBERSHOP — umów się online: https://app.example.com/pl/b/gestalt-barbershop',
      url,
      title: 'GESTALT BARBERSHOP',
    });
  });

  it('keeps names and URLs literal when filling the share text', () => {
    const name = 'Salon $& {url}';
    const link = url + '?ref=$&';
    expect(shareMessage('{name} / {url}', name, link)).toEqual({
      title: name,
      url: link,
      message: `${name} / ${link}`,
    });
  });

  it('copies the encoded booking link when the native share sheet fails', async () => {
    const name = 'Łódź / A&B #1';
    const link = bookingUrl('https://app.example.com', 'pl', name);
    const salon = shareMessage(DICTIONARIES.pl.salon.shareText, name, link);
    expect(salon.message).toBe(
      'Łódź / A&B #1 — umów się online: https://app.example.com/pl/b/%C5%81%C3%B3d%C5%BA%20%2F%20A%26B%20%231',
    );
    const native = vi.fn().mockRejectedValue(new Error('Share sheet unavailable'));
    const copy = vi.fn().mockResolvedValue(undefined);
    await expect(shareSalon(salon, { native, copy })).resolves.toBe('copied');
    expect(copy).toHaveBeenCalledExactlyOnceWith(link);
  });

  it('every language has the link and the name in the text', () => {
    for (const d of Object.values(DICTIONARIES)) {
      expect(d.salon.shareText).toContain('{name}');
      expect(d.salon.shareText).toContain('{url}');
      expect(d.salon.shareFailed).toContain('{url}');
    }
  });

  it('uses the phone’s share sheet when there is one', async () => {
    const native = vi.fn().mockResolvedValue({ action: 'sharedAction' });
    const copy = vi.fn();
    expect(await shareSalon(content, { native, copy })).toBe('shared');
    expect(native).toHaveBeenCalledWith(content);
    expect(copy).not.toHaveBeenCalled();
    native.mockResolvedValue({ action: 'dismissedAction' });
    expect(await shareSalon(content, { native, copy })).toBe('cancelled');
    expect(copy).not.toHaveBeenCalled();
  });

  it('in a browser: its share menu, or the link is copied', async () => {
    const webShare = vi.fn().mockResolvedValue(undefined);
    expect(await shareSalon(content, { webShare })).toBe('shared');
    expect(webShare).toHaveBeenCalledWith({
      title: 'GESTALT BARBERSHOP',
      text: content.message,
      url,
    });

    const closed = Object.assign(new Error('closed'), { name: 'AbortError' });
    const copy = vi.fn().mockResolvedValue(undefined);
    expect(await shareSalon(content, { webShare: vi.fn().mockRejectedValue(closed), copy })).toBe(
      'cancelled',
    );
    expect(copy).not.toHaveBeenCalled();

    expect(await shareSalon(content, { copy })).toBe('copied');
    expect(copy).toHaveBeenCalledWith(url);
    expect(
      await shareSalon(content, { webShare: vi.fn().mockRejectedValue(new Error('nope')), copy }),
    ).toBe('copied');
  });

  it('says so when nothing works', async () => {
    expect(await shareSalon(content, {})).toBe('failed');
    expect(await shareSalon(content, { copy: vi.fn().mockRejectedValue(new Error('no')) })).toBe(
      'failed',
    );
  });
});

describe('"Udostępnij wizytę" (task 411)', () => {
  it('keeps placeholder-like text inside a service name', () => {
    const visit = {
      service: 'Pakiet {salon}',
      salon: 'Gestalt',
      staff: '',
      day: '',
      time: '',
      address: '',
    };
    expect(visitShareMessage('{service} — {salon}', visit, url).message).toBe(
      'Pakiet {salon} — Gestalt',
    );
  });

  it('fills in the visit and copies the whole text when nothing else can share', async () => {
    const content = visitShareMessage(
      'Moja wizyta: {service} u {staff} — {day}, godz. {time}. {salon}, {address}. Dojazd: {url}',
      {
        service: 'Strzyżenie',
        staff: 'Kasia',
        day: 'piątek, 14 listopada',
        time: '12:00',
        salon: 'GESTALT',
        address: 'ul. Łopuszańska 32, Warszawa',
      },
      'https://maps.test/x',
    );
    expect(content).toEqual({
      message:
        'Moja wizyta: Strzyżenie u Kasia — piątek, 14 listopada, godz. 12:00. GESTALT, ul. Łopuszańska 32, Warszawa. Dojazd: https://maps.test/x',
      url: 'https://maps.test/x',
      title: 'GESTALT',
    });
    const copied: string[] = [];
    const tools = { copy: async (text: string) => void copied.push(text) };
    expect(await shareSalon(content, tools, 'message')).toBe('copied');
    expect(await shareSalon(content, tools)).toBe('copied');
    expect(copied).toEqual([content.message, 'https://maps.test/x']);
  });
});

it('does not open a second phone sheet or copy visit details while sharing a salon', async () => {
  const native = vi
    .fn()
    .mockResolvedValueOnce({ action: 'dismissedAction' })
    .mockRejectedValueOnce(new Error('Already presenting'));
  const copy = vi.fn();
  const visit = { ...content, message: 'My appointment at 10:00' };
  const first = shareSalon(content, { native, copy });
  const second = shareSalon(visit, { native, copy }, 'message');
  expect(await Promise.all([first, second])).toEqual(['cancelled', 'cancelled']);
  expect(native).toHaveBeenCalledTimes(1);
  expect(copy).not.toHaveBeenCalled();
  native.mockReset().mockResolvedValue({ action: 'sharedAction' });
  expect(await shareSalon(visit, { native, copy }, 'message')).toBe('shared');
});

it('keeps visit details off the clipboard while a browser share menu is open', async () => {
  const webShare = vi
    .fn()
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new DOMException('Already sharing', 'InvalidStateError'));
  const copy = vi.fn();
  const visit = { ...content, message: 'My appointment at 10:00' };
  const first = shareSalon(content, { webShare, copy });
  const second = shareSalon(visit, { webShare, copy }, 'message');
  expect(await Promise.all([first, second])).toEqual(['shared', 'cancelled']);
  expect(webShare).toHaveBeenCalledTimes(1);
  expect(copy).not.toHaveBeenCalled();
  webShare.mockReset().mockResolvedValue(undefined);
  expect(await shareSalon(visit, { webShare, copy }, 'message')).toBe('shared');
});
