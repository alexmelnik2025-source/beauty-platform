// Web preview: store only public product rows in localStorage. Keep guest receipts in
// IndexedDB, encrypted with a non-exportable Web Crypto key. No plaintext fallback.
type Sealed = { key: CryptoKey; iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer };

function receiptRecord(id: string, value?: Sealed | null) {
  return new Promise<Sealed | undefined>((resolve, reject) => {
    const open = indexedDB.open('beauty.market', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('receipts');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('receipts', value === undefined ? 'readonly' : 'readwrite');
      const store = tx.objectStore('receipts');
      const read = value === undefined ? store.get(id) : undefined;
      if (value === null) store.delete(id);
      else if (value) store.put(value, id);
      tx.oncomplete = () => resolve(read?.result);
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  });
}

export async function readGuestData(id: string, secureOnly: boolean) {
  if (!secureOnly) return globalThis.localStorage?.getItem(id);
  const record = await receiptRecord(id);
  if (!record) return null;
  const { key, iv, data } = record;
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data));
}

export async function writeGuestData(id: string, value: string | null, secureOnly: boolean) {
  if (!secureOnly) {
    if (value === null) globalThis.localStorage?.removeItem(id);
    else globalThis.localStorage?.setItem(id, value);
  } else if (value === null) {
    await receiptRecord(id, null);
  } else {
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      new TextEncoder().encode(value),
    );
    await receiptRecord(id, { key, iv, data });
  }
}
