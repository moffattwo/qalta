// Хранилище внутри телефона (IndexedDB — встроенная база данных браузера).
// Сюда попадают только зашифрованные «конверты».
import { dueKinds, extraSnapshots, openWithLock } from './core.js';

let dbPromise;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('qalta', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('kv');
      req.result.createObjectStore('snapshots', { keyPath: 'id', autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

// Ждём конца всей транзакции: только тогда запись действительно сохранена.
async function run(storeName, mode, action) {
  const tx = (await db()).transaction(storeName, mode);
  const req = action(tx.objectStore(storeName));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('Не удалось записать. Проверьте, есть ли свободное место.'));
  });
}

export const get = (key) => run('kv', 'readonly', (s) => s.get(key));
export const set = (key, value) => run('kv', 'readwrite', (s) => s.put(value, key));
export const listSnapshots = () => run('snapshots', 'readonly', (s) => s.getAll());

// Новая копия: записать → перечитать и открыть → только потом удалить лишние.
export async function addSnapshot(kind, envelope, lock, now) {
  const id = await run('snapshots', 'readwrite', (s) => s.add({ kind, at: now, envelope }));
  const saved = await run('snapshots', 'readonly', (s) => s.get(id));
  await openWithLock(saved.envelope, lock);
  for (const old of extraSnapshots(await listSnapshots())) {
    await run('snapshots', 'readwrite', (s) => s.delete(old.id));
  }
}

export async function autoSnapshots(envelope, lock, now) {
  for (const kind of dueKinds(await listSnapshots(), now)) await addSnapshot(kind, envelope, lock, now);
}
