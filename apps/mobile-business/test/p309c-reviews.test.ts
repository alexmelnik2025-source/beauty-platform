import { createElement, type ReactElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { BusinessApi, type SalonReviews } from '../src/api';
import { DICTIONARIES } from '../src/i18n';
import type { Review } from '../src/reviews';
import { ReviewsScreen } from '../src/screens/ReviewsScreen';

const review: Review = {
  id: 'one',
  rating: 5,
  text: 'Great',
  customerId: null,
  customerName: null,
  staffId: 'staff',
  staffName: 'Anna',
  serviceName: 'Cut',
  appointmentId: 'visit',
  visitStartAt: '2026-12-01T10:00:00Z',
  createdAt: '2026-12-01T12:00:00Z',
  updatedAt: '2026-12-01T12:00:00Z',
  reply: null,
  repliedAt: null,
};
type Submit = (
  item: Review,
  value: string | null,
  editor: { editing: boolean },
  saved: () => void,
) => Promise<void>;
let submit: Submit;
vi.mock('react-native', async () => ({
  ...(await vi.importActual<object>('react-native-web')),
  FlatList: ({
    renderItem,
  }: {
    renderItem: (row: { item: Review }) => ReactElement<{ reply: Submit }>;
  }) => {
    submit = renderItem({ item: review }).props.reply;
    return null;
  },
}));
vi.mock('../src/screens/HistoryScreen', () => ({
  SalonReadCache: class {},
  useScreenLifetime: () => ({ current: new AbortController() }),
  withNetworkTimeout: (request: Promise<unknown>) => request,
}));
const { renderToStaticMarkup } = await vi.importActual<{
  renderToStaticMarkup(node: ReactNode): string;
}>('react-dom/server');

it.each([{}, { id: 'one', reply: 'Thanks' }, { id: 'other' }, null])(
  'keeps the draft on incomplete confirmation %j and verifies before retry',
  async (response) => {
    const api = new BusinessApi('', { get: vi.fn(), set: vi.fn() });
    const write = vi.spyOn(api, 'replyToReview').mockResolvedValue(response as Review);
    const saved = { ...review, reply: 'Thanks', repliedAt: '2026-12-01T13:00:00Z' };
    const read = vi
      .spyOn(api, 'reviews')
      .mockResolvedValue({ items: [saved], nextBefore: null } as SalonReviews);
    renderToStaticMarkup(
      createElement(ReviewsScreen, {
        api,
        t: DICTIONARIES.en,
        locale: 'en',
        timeZone: 'Europe/Warsaw',
        onBack: vi.fn(),
        salon: {
          orgId: 'org',
          locationId: 'loc',
          role: 'owner',
          currency: 'PLN',
          city: '',
          locationName: 'Salon',
          orgName: 'Org',
        },
      }),
    );
    const clearDraft = vi.fn();
    const publish = () => submit(review, 'Thanks', { editing: true }, clearDraft);
    await publish();
    expect(clearDraft).not.toHaveBeenCalled();
    await publish();
    expect(read).toHaveBeenCalledOnce();
    expect(write).toHaveBeenCalledOnce();
    expect(clearDraft).toHaveBeenCalledOnce();
  },
);
