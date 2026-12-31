import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({ OS: 'ios' }));
vi.mock('react-native', () => ({ Platform: platform }));

beforeEach(() => {
  platform.OS = 'ios';
  vi.stubGlobal('__DEV__', false);
  vi.stubEnv('EXPO_PUBLIC_API_URL', ' https://api.example.org:8443/v1 ');
  vi.stubEnv('EXPO_PUBLIC_WEB_URL', ' https://example.org/book/ ');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

for (const name of ['EXPO_PUBLIC_API_URL', 'EXPO_PUBLIC_WEB_URL']) {
  it.each([
    undefined,
    '   ',
    'not a URL',
    'https://',
    'https:example.org',
    'https://localhost:4000',
    'https://router.lan',
    'https://macbook',
    'http://example.org',
    'https://LOCALHOST.:4000',
    'https://api.localhost',
    'https://macbook.local',
    'https://127.0.0.2',
    'https://127.1',
    'https://0.0.0.0',
    'https://10.0.2.2',
    'https://172.16.0.1',
    'https://172.20.10.2:4000',
    'https://172.31.255.255',
    'https://192.168.1.2/path',
    'https://169.254.1.2',
    'https://[::1]',
    'https://[::ffff:192.168.1.2]',
    'https://[fd00::1]',
    'https://[fe80::1]',
  ])(`stops a phone release with ${name} = %j`, async (value) => {
    platform.OS = name === 'EXPO_PUBLIC_API_URL' ? 'ios' : 'android';
    vi.stubEnv(name, value);
    await expect(import('../src/config')).rejects.toThrow(new RegExp(`${name}.*HTTPS`, 'i'));
  });
}

it('keeps public HTTPS paths and ports in a release', async () => {
  expect(await import('../src/config')).toMatchObject({
    API_URL: 'https://api.example.org:8443/v1',
    WEB_URL: 'https://example.org/book/',
  });
});

it('distinguishes a numeric DNS label from a private IP address', async () => {
  vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://10.example.org');
  vi.stubEnv('EXPO_PUBLIC_WEB_URL', 'https://[2001:db8::1]');
  expect(await import('../src/config')).toMatchObject({
    API_URL: 'https://10.example.org',
    WEB_URL: 'https://[2001:db8::1]',
  });
});

it('allows public addresses outside the private 172.16/12 range', async () => {
  platform.OS = 'android';
  vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://172.32.0.1');
  vi.stubEnv('EXPO_PUBLIC_WEB_URL', 'https://172.15.255.255');
  expect(await import('../src/config')).toMatchObject({
    API_URL: 'https://172.32.0.1',
    WEB_URL: 'https://172.15.255.255',
  });
});

it.each(['ios', 'android'])('keeps development on the Mac network on %s', async (os) => {
  platform.OS = os;
  vi.stubGlobal('__DEV__', true);
  vi.stubEnv('EXPO_PUBLIC_API_URL', 'http://172.20.10.2:4000');
  vi.stubEnv('EXPO_PUBLIC_WEB_URL', 'http://192.168.1.2:3000');
  expect(await import('../src/config')).toMatchObject({
    API_URL: 'http://172.20.10.2:4000',
    WEB_URL: 'http://192.168.1.2:3000',
  });
});

it('keeps the web preview on the same origin even in an exported bundle', async () => {
  platform.OS = 'web';
  vi.stubEnv('EXPO_PUBLIC_API_URL', undefined);
  vi.stubEnv('EXPO_PUBLIC_WEB_URL', undefined);
  expect((await import('../src/config')).API_URL).toBe('');
});
