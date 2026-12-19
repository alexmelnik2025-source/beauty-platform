import { useEffect, useState } from 'react';

// These sections share the parent's vertical scroll. Yield between batches instead
// of nesting another vertical list or blocking the first paint of a large response.
export function useBatchedRows<T>(items: T[]) {
  const batchSize = 20;
  const [limit, setLimit] = useState(batchSize);
  useEffect(() => {
    // A shorter result must not leave the next list with a huge initial batch.
    const lastBatch = Math.max(1, Math.ceil(items.length / batchSize)) * batchSize;
    if (limit > lastBatch) setLimit(lastBatch);
    if (limit >= items.length) return;
    const frame = requestAnimationFrame(() => setLimit(limit + batchSize));
    return () => cancelAnimationFrame(frame);
  }, [items.length, limit]);
  return items.slice(0, limit);
}
