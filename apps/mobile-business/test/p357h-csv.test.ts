import { expect, it, vi } from 'vitest';
import { csvTools } from '../src/screens/csvTools';
import { shareCsv } from '../src/share';

const share = vi.hoisted(() => vi.fn());
vi.mock('react-native', () => ({ Platform: { OS: 'android' }, Share: { share } }));

it('rejects a zero-length CSV with a mixed-case media type and shares the next Polish export intact', async () => {
  const tools = csvTools('Text/CSV ; charset=UTF-8');
  const fileName = 'Zamówienia Łódź.csv';
  await expect(shareCsv({ fileName, csv: '' }, tools)).resolves.toBe('failed');
  expect(share).not.toHaveBeenCalled();

  const message = 'Nazwa;Opis;Uwagi\r\n"Żółć; ""Łódź""";"Gęś\r\nŹdźbło";\r\n';
  share.mockResolvedValueOnce({ action: 'sharedAction' });
  await expect(shareCsv({ fileName, csv: message }, tools)).resolves.toBe('shared');
  expect(share).toHaveBeenCalledExactlyOnceWith({ title: fileName, message });
});
