// Küçük IndexedDB sarmalayıcı: tarayıcı kurtarma kopyaları ve son projeler.
let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('demet', 2);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains('recent')) r.result.createObjectStore('recent', { keyPath: 'id' });
      // 2: anahtar–değer deposu (kurum kütüphanesi)
      if (!r.result.objectStoreNames.contains('kv')) r.result.createObjectStore('kv', { keyPath: 'k' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
const req = <T>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
export async function idbPut(store: string, v: unknown) { const d = await db(); return req(d.transaction(store, 'readwrite').objectStore(store).put(v)); }
export async function idbGetAll(store: string) { const d = await db(); return req(d.transaction(store).objectStore(store).getAll()); }
export async function idbDel(store: string, k: string) { const d = await db(); return req(d.transaction(store, 'readwrite').objectStore(store).delete(k)); }
export async function idbGet(store: string, k: string) { const d = await db(); return req(d.transaction(store).objectStore(store).get(k)); }
