import { afterEach, expect, it, vi } from 'vitest';
import { BusinessApi } from '../src/api';
import { csvTools } from '../src/screens/csvTools';
import { shareCsv } from '../src/share';

const { platform, share } = vi.hoisted(() => ({ platform: { OS: 'web' }, share: vi.fn() }));
vi.mock('react-native', () => ({ Platform: platform, Share: { share } }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.useRealTimers();
});

function browser() {
  vi.useFakeTimers();
  const link = { click: vi.fn(), remove: vi.fn() };
  vi.stubGlobal('document', { createElement: () => link, body: { appendChild: vi.fn() } });
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:csv');
  return { link, create };
}

it.each(['web', 'android', 'ios'])(
  'rejects a missing export on %s and allows a header-only retry',
  async (os) => {
    platform.OS = os;
    const { link, create } = browser();
    share.mockResolvedValue({ action: 'sharedAction' });
    const header = '"Ім’я";"Телефон"\r\n';
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ accessToken: 'access', refreshToken: 'refresh' }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(header));
    const api = new BusinessApi('https://api.test', { get: vi.fn(), set: vi.fn() }, fetchFn);
    await api.verifyCode({ email: 'staff@example.com' }, '123456', 'uk');
    const tools = csvTools();
    const download = async () => shareCsv(await api.clientsCsv('org', 'uk'), tools);

    await expect(download()).resolves.toBe('failed');
    expect(create).not.toHaveBeenCalled();
    expect(share).not.toHaveBeenCalled();

    await expect(download()).resolves.toBe(os === 'web' ? 'downloaded' : 'shared');
    if (os === 'web') {
      expect(link.click).toHaveBeenCalledOnce();
      expect(await (create.mock.calls[0]![0] as Blob).text()).toBe(header);
    } else {
      expect(share).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: header }));
    }
  },
);

it.each(['Imię', 'Name', 'Ім’я', 'Имя'])(
  'keeps %s, escaped quotes, line breaks and formula guards intact',
  async (label) => {
    const body = `"${label}";"Żaneta ""A""\r\nБ";"'=1+2";"'+1+2";"'-1+2";"'@A1";"+48123456789"\r\n`;
    const file = { fileName: 'clients.csv', csv: '\uFEFF' + body };
    platform.OS = 'web';
    const { create } = browser();
    await expect(shareCsv(file, csvTools())).resolves.toBe('downloaded');
    expect(Buffer.from(await (create.mock.calls[0]![0] as Blob).arrayBuffer())).toEqual(
      Buffer.from(file.csv),
    );

    platform.OS = 'ios';
    share.mockResolvedValue({ action: 'sharedAction' });
    await expect(shareCsv(file, csvTools())).resolves.toBe('shared');
    expect(share).toHaveBeenCalledExactlyOnceWith({ title: file.fileName, message: body });
  },
);
