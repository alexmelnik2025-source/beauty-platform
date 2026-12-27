import { expect, it, jest } from '@jest/globals';

it.each(['web', 'ios', 'android'])('applies browser wrapping only on web (%s)', (OS) => {
  jest.isolateModules(() => {
    jest.doMock('react-native', () => ({ Platform: { OS } }));
    const { wrapText } = jest.requireActual<typeof import('../src/screens/profile/text')>(
      '../src/screens/profile/text',
    );
    expect(wrapText).toEqual(
      OS === 'web' ? { whiteSpace: 'pre-line', overflowWrap: 'anywhere' } : {},
    );
  });
});
