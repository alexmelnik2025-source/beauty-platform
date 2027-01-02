import {
  ApiError,
  newRequestKey,
  type ClientApi,
  type Locale,
  type MarketBasket,
  type MergedMarketBasket,
  type PlacedMarketOrder,
} from '../../api';
import { LOCALES } from '../../i18n';
import type { marketRequests, SavedMerge, SavedOrder } from '../../storage';
import { withNetworkTimeout } from '../../withNetworkTimeout';

export type SharedBasketState = {
  /** undefined until the first answer. */
  basket?: MarketBasket;
  busy: boolean;
  ordering: boolean;
  /** The guest basket is not taken over yet; it is still on this device. */
  merging: boolean;
  /** This server has no Market basket yet: everything stays on the device, as before. */
  unsupported: boolean;
  failure?: { error: unknown; during: 'read' | 'change' | 'order'; retry: () => void };
  /** The code of a refusal that came with the fresh basket. */
  notice?: string;
  /** The salon whose chosen pickup time was refused. */
  badPickup?: { slug: string; attempt: number };
  skipped: MergedMarketBasket['skipped'];
  order?: PlacedMarketOrder['order'];
};

type Options = {
  api: ClientApi;
  personId: string;
  store: typeof marketRequests;
  /** What the client chose as a guest, still on this device. */
  guest: SavedMerge['items'];
  onMerged: (marketOfferIds: string[]) => void;
  onEnded: () => void;
};

/** The server may have placed the order although no usable answer came back. */
function unanswered(error: unknown) {
  return (
    !(error instanceof ApiError) || error.status >= 500 || [401, 408, 429].includes(error.status)
  );
}

const isMissing = (error: unknown) => error instanceof ApiError && error.status === 404;

// Storage checks the owner, but parsed JSON can still be incomplete.
function hasText(value: unknown) {
  return typeof value === 'string' && value.trim().length > 0;
}

function validMerge({ mergeId, items }: SavedMerge) {
  return hasText(mergeId) && Array.isArray(items) && items.length > 0 && items.every(validLine);
}

function validLine(line: { marketOfferId: string; quantity: number }) {
  return (
    hasText(line?.marketOfferId) &&
    Number.isInteger(line.quantity) &&
    line.quantity >= 1 &&
    line.quantity <= 999
  );
}

// A missing calculation is not the explicit null of an empty basket.
function validBasket(basket: MarketBasket) {
  return (
    Number.isInteger(basket?.revision) &&
    Number.isSafeInteger(basket.totalGrosze) &&
    (basket.calculation === null || hasText(basket.calculation?.version)) &&
    Array.isArray(basket.unavailable) &&
    basket.unavailable.every(validLine) &&
    Array.isArray(basket.parts) &&
    basket.parts.every(
      (part) =>
        hasText(part?.salon?.slug) &&
        part.pickup &&
        Array.isArray(part.items) &&
        part.items.every(validLine) &&
        (basket.calculation === null ||
          (hasText(part.salon.name) &&
            Number.isSafeInteger(part.subtotalGrosze) &&
            part.items.every(
              (item) => hasText(item.name) && Number.isSafeInteger(item.totalGrosze),
            ))),
    )
  );
}

function checkedBasket(basket: MarketBasket) {
  if (!validBasket(basket)) throw new TypeError('Incomplete market basket');
  return basket;
}

export function quantityOf(basket: MarketBasket | undefined, marketOfferId: string) {
  const lines = [...(basket?.parts.flatMap((p) => p.items) ?? []), ...(basket?.unavailable ?? [])];
  return lines.find((line) => line.marketOfferId === marketOfferId)?.quantity ?? 0;
}

/**
 * Task A20L: the Market basket of one signed-in client, kept on the server. Requests run one after
 * another, so every change is sent with the revision the previous answer brought.
 */
export class SharedBasket {
  private state: SharedBasketState;
  private readonly listeners = new Set<() => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private jobs = 0;
  private closed = false;
  private restored = false;
  private merge?: SavedMerge;
  private attempt?: SavedOrder;

  constructor(private readonly options: Options) {
    this.state = {
      busy: false,
      ordering: false,
      merging: options.guest.length > 0,
      unsupported: false,
      skipped: [],
    };
  }

  readonly snapshot = () => this.state;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private set(patch: Partial<SharedBasketState>) {
    if (this.closed) return;
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  /** The session ended. What was not taken over is still in the guest basket on this device. */
  close() {
    this.closed = true;
    if (this.state.merging && this.options.guest.length) void this.options.store.merge.set(null);
  }

  private run(during: 'read' | 'change' | 'order', work: () => Promise<void>) {
    this.jobs++;
    if (during === 'order') this.set({ ordering: true });
    const job = this.queue.then(async () => {
      if (this.closed || this.state.unsupported) return;
      // Reading the basket again must not hide why a change was not made.
      const reading = during === 'read';
      const kept =
        reading && this.state.failure?.during !== 'read' ? this.state.failure : undefined;
      this.set({ busy: true, failure: kept, notice: reading ? this.state.notice : undefined });
      try {
        await work();
      } catch (error) {
        if (this.closed) return;
        if (error instanceof ApiError && error.basket && validBasket(error.basket))
          this.set({ basket: error.basket, notice: error.code, failure: undefined });
        else {
          const retry = () => {
            if (!this.jobs && this.state.failure?.retry === retry) void this.run(during, work);
          };
          this.set({ failure: kept ?? { error, during, retry } });
        }
        if (error instanceof ApiError && error.status === 401) this.options.onEnded();
      }
    });
    this.queue = job.finally(() => {
      this.jobs--;
      this.set({ busy: this.jobs > 0, ...(during === 'order' && { ordering: false }) });
    });
    return this.queue;
  }

  /** Prices, stock and times as they are now, unless a request is already on its way. */
  load() {
    return this.jobs ? this.queue : this.run('read', () => this.read());
  }

  private async fetchBasket() {
    const basket = await withNetworkTimeout(this.options.api.marketBasket());
    return checkedBasket(basket);
  }

  private async read() {
    const { personId, store, guest } = this.options;
    if (!this.restored) {
      const order = await store.order.get(personId);
      if (order && hasText(order.key) && hasText(order.version) && LOCALES.includes(order.locale))
        this.attempt = order;
      const merge = await store.merge.get(personId);
      // A restart now restores the guest rows as well as an unanswered merge.
      if (
        merge &&
        validMerge(merge) &&
        (!guest.length || JSON.stringify(merge.items) === JSON.stringify(guest))
      ) {
        this.merge = merge;
      } else if (guest.length) {
        this.merge = { personId, mergeId: newMergeId(), items: guest };
        await store.merge.set(this.merge);
      }
      this.restored = true;
    }
    try {
      if (this.merge) await this.takeOver(this.merge);
      else this.set({ basket: await this.fetchBasket() });
    } catch (error) {
      if (!isMissing(error)) throw error;
      this.merge = undefined;
      void store.merge.set(null);
      this.set({ unsupported: true, merging: false });
      return;
    }
    await this.settle();
  }

  private async takeOver({ mergeId, items }: SavedMerge) {
    const { api, store, onMerged } = this.options;
    this.set({ merging: true });
    let skipped: SharedBasketState['skipped'] = [];
    let basket: MarketBasket;
    let taken = true;
    try {
      ({ basket, skipped } = await withNetworkTimeout(api.mergeBasket(mergeId, items)));
    } catch (error) {
      if (unanswered(error) || isMissing(error)) throw error;
      // Refused for good: the products stay on this device and are ordered per salon, as before.
      taken = false;
      basket = await this.fetchBasket();
    }
    if (this.closed) return;
    this.merge = undefined;
    if (taken) onMerged(items.map((i) => i.marketOfferId));
    this.set({ basket, skipped, merging: false });
    await store.merge.set(null);
  }

  /**
   * An order that was sent but not answered. Once the basket has another version, that order either
   * exists or never will, and sending it again with its key only tells which.
   */
  private async settle(quiet = false) {
    const { attempt } = this;
    if (this.closed || !attempt || this.state.basket?.calculation?.version === attempt.version)
      return;
    try {
      await this.send(attempt);
    } catch (error) {
      if (!quiet || !(error instanceof ApiError) || !error.basket) throw error;
      this.set({ basket: error.basket });
    }
  }

  private async send(attempt: SavedOrder) {
    const { api, store } = this.options;
    try {
      const { order, basket } = await withNetworkTimeout(
        api.orderBasket(attempt.version, attempt.locale, attempt.key),
      );
      this.set({ order, basket, failure: undefined });
    } catch (error) {
      if (unanswered(error)) throw error;
      this.attempt = undefined;
      await store.order.set(null);
      if (error instanceof ApiError && !error.basket)
        this.set({ basket: await this.fetchBasket() });
      throw error;
    }
    this.attempt = undefined;
    await store.order.set(null);
  }

  /** `seen` is what this change starts from: untouched elsewhere, it is safe to send it again. */
  private prepareWrite(
    seen: (basket: MarketBasket) => unknown,
    send: (basket: MarketBasket) => Promise<MarketBasket>,
  ) {
    // Keep progress across retries of this one action, including after a basket refresh.
    let original: MarketBasket | undefined;
    let applied = false;
    return async () => {
      if (applied) return this.settle(true);
      if (!this.state.basket) await this.read();
      if (this.closed || !this.state.basket) return;
      let before = this.state.basket;
      if (original && seen(original) !== seen(before)) {
        this.set({ notice: 'BASKET_CHANGED' });
        return;
      }
      original = before;
      let basket: MarketBasket;
      try {
        try {
          basket = await withNetworkTimeout(send(before));
        } catch (error) {
          const fresh =
            error instanceof ApiError && error.code === 'BASKET_CHANGED' ? error.basket : undefined;
          if (this.closed) return;
          if (!fresh || !validBasket(fresh) || seen(fresh) !== seen(before)) throw error;
          before = fresh;
          basket = await withNetworkTimeout(send(before));
        }
      } catch (error) {
        if (this.closed) return;
        if (!isMissing(error)) throw error;
        this.set({
          basket: await this.fetchBasket(),
          notice: 'GONE',
        });
        return;
      }
      this.set({ basket: checkedBasket(basket) });
      applied = true;
      await this.settle(true);
    };
  }

  /** Resolves to false when this server keeps no basket and the device has to. */
  async change(marketOfferId: string, next: (quantity: number) => number) {
    await this.run(
      'change',
      this.prepareWrite(
        (basket) => quantityOf(basket, marketOfferId),
        (basket) => {
          const quantity = Math.max(0, Math.min(999, next(quantityOf(basket, marketOfferId))));
          return this.options.api.setBasketItem(marketOfferId, quantity, basket.revision);
        },
      ),
    );
    return !this.state.unsupported;
  }

  pickup(slug: string, pickupAt: string) {
    const write = this.prepareWrite(
      (basket) => basket.parts.find((p) => p.salon.slug === slug)?.pickup.at,
      (basket) => this.options.api.setBasketPickup(slug, pickupAt, basket.revision),
    );
    return this.run('change', async () => {
      try {
        await write();
        this.set({ badPickup: undefined });
      } catch (error) {
        if (!(error instanceof ApiError && error.code === 'INVALID_PICKUP_TIME')) throw error;
        this.set({ badPickup: { slug, attempt: (this.state.badPickup?.attempt ?? 0) + 1 } });
      }
    });
  }

  /** Orders the version the client sees; a second tap while it is being sent does nothing. */
  async order(version: string, locale: Locale) {
    if (this.jobs) return;
    await this.run('order', async () => {
      const { api, personId, store } = this.options;
      if (!this.attempt) {
        const basket = await withNetworkTimeout(api.confirmBasket(version));
        this.set({ basket });
        this.attempt = { personId, version, locale, key: newRequestKey() };
        // Kept before it is sent: after a lost connection or a restart the same key is used.
        await store.order.set(this.attempt);
      }
      await this.send(this.attempt);
    });
  }

  /** The client has read what the last answers said. */
  dismiss() {
    this.set({ order: undefined, skipped: [] });
  }
}

/** The server accepts only a UUID here, which `newRequestKey` cannot promise on older phones. */
export function newMergeId() {
  const key = newRequestKey();
  if (key.length === 36) return key;
  return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () =>
    Math.floor(Math.random() * 16).toString(16),
  );
}
