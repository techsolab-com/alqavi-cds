/**
 * The PC's offline storage (IndexedDB — survives closing the browser and
 * power cuts; not cleared like the session).
 *   kv     — small values: snapshot, settings
 *   cache  — the last answer of each GET the screens made (key = url + params)
 *   queue  — entries made offline, waiting to be sent (key = client_ref)
 *   sent   — entries already sent, kept 60 days for reprint / reference
 */
const DB_NAME = 'alqavi-offline';
const VERSION = 1;
export type Store = 'kv' | 'cache' | 'queue' | 'sent';

let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            for (const s of ['kv', 'cache', 'queue', 'sent']) {
                if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => { dbp = null; reject(req.error); };
    });
    return dbp;
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

export async function idbGet<T = any>(store: Store, key: string): Promise<T | undefined> {
    const db = await open();
    return wrap(db.transaction(store, 'readonly').objectStore(store).get(key)) as Promise<T | undefined>;
}

export async function idbSet(store: Store, key: string, value: any): Promise<void> {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
    });
}

export async function idbDel(store: Store, key: string): Promise<void> {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

export async function idbAll<T = any>(store: Store): Promise<T[]> {
    const db = await open();
    return wrap(db.transaction(store, 'readonly').objectStore(store).getAll()) as Promise<T[]>;
}

/** Every [key, value] whose key starts with `prefix`. */
export async function idbPrefix<T = any>(store: Store, prefix: string): Promise<[string, T][]> {
    const db = await open();
    const os = db.transaction(store, 'readonly').objectStore(store);
    const range = IDBKeyRange.bound(prefix, prefix + '￿');
    const [keys, vals] = await Promise.all([wrap(os.getAllKeys(range)), wrap(os.getAll(range))]) as [IDBValidKey[], T[]];
    return keys.map((k, i) => [String(k), vals[i]]);
}

/** Read-modify-write of one key in a single transaction (no lost updates between windows). */
export async function idbUpdate<T = any>(store: Store, key: string, fn: (old: T | undefined) => T): Promise<T> {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        const os = tx.objectStore(store);
        let out: T;
        const g = os.get(key);
        g.onsuccess = () => { out = fn(g.result as T | undefined); os.put(out, key); };
        tx.oncomplete = () => resolve(out);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
    });
}
