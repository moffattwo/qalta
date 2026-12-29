// Расчёты, шифрование и правила копий. Здесь нет ничего про экран,
// поэтому всё это проверяется тестами (tests/core.test.js).

export const BANKS = [
  { id: 'kaspi', name: 'Kaspi', color: '#e0261b' },
  { id: 'halyk', name: 'Halyk', color: '#0a9d4b' },
  { id: 'freedom', name: 'Freedom', color: '#1668e3' },
  { id: 'forte', name: 'Forte', color: '#8b3fd1' },
  { id: 'alatau', name: 'Alatau City', color: '#f57c00' },
  { id: 'cash', name: 'Наличные', color: '#f5c400' },
];

export const CURRENCIES = { KZT: '₸', USD: '$' };

// ---------- Деньги: только целые числа (тиыны и центы) ----------

// «1 234,56» → 123456. Непонятный ввод → null.
export function parseMoney(text) {
  const clean = String(text).replace(/\s/g, '').replace('−', '-').replace(',', '.');
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(clean);
  if (!m) return null;
  const minor = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0') || 0);
  if (!Number.isSafeInteger(minor)) return null;
  return m[1] && minor ? -minor : minor;
}

export function formatMoney(minor, currency) {
  const abs = Math.abs(minor);
  const whole = String(Math.trunc(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
  const cents = abs % 100;
  const tail = cents ? ',' + String(cents).padStart(2, '0') : '';
  return `${minor < 0 ? '−' : ''}${whole}${tail}\u00a0${CURRENCIES[currency]}`;
}

export function totals(accounts) {
  const sum = {};
  for (const a of accounts) sum[a.currency] = (sum[a.currency] ?? 0) + a.initial;
  return sum;
}

// ---------- Данные ----------

export const SCHEMA = 1;

export function emptyData() {
  return { schema: SCHEMA, accounts: [], operations: [] };
}

export function checkData(data) {
  if (!data || !Array.isArray(data.accounts) || !Array.isArray(data.operations)) {
    throw new Error('Это не данные Qalta.');
  }
  if (data.schema > SCHEMA) throw new Error('Копия сделана более новой версией Qalta. Сначала обновите приложение.');
  return data;
}

// ---------- Шифрование ----------

export const ITERATIONS = 600_000;
const enc = new TextEncoder();
const dec = new TextDecoder();

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deriveKey(password, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function newKey(password, iterations = ITERATIONS) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { key: await deriveKey(password, salt, iterations), salt: toBase64(salt), iterations };
}

// «Конверт» — зашифрованные данные и всё нужное, чтобы открыть их паролем.
export async function seal(data, lock, now = Date.now()) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, lock.key, enc.encode(JSON.stringify(data)));
  return {
    app: 'qalta', format: 1, savedAt: now,
    salt: lock.salt, iterations: lock.iterations,
    iv: toBase64(iv), data: toBase64(new Uint8Array(bytes)),
  };
}

export async function openWithLock(envelope, lock) {
  const bytes = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(envelope.iv) }, lock.key, fromBase64(envelope.data));
  return checkData(JSON.parse(dec.decode(bytes)));
}

export async function openWithPassword(envelope, password) {
  const key = await deriveKey(password, fromBase64(envelope.salt), envelope.iterations);
  const lock = { key, salt: envelope.salt, iterations: envelope.iterations };
  try {
    return { data: await openWithLock(envelope, lock), lock };
  } catch (e) {
    if (e.name === 'OperationError') throw new Error('Неверный пароль.');
    throw e;
  }
}

export function parseBackup(text) {
  let e;
  try { e = JSON.parse(text); } catch { e = null; }
  const ok = e && e.app === 'qalta' && e.format === 1
    && ['salt', 'iv', 'data'].every((k) => typeof e[k] === 'string')
    && Number.isInteger(e.iterations) && e.iterations > 0 && e.iterations <= 5_000_000;
  if (!ok) throw new Error('Это не файл копии Qalta.');
  return e;
}

// ---------- Автокопии и напоминание ----------

const DAY = 86_400_000;
export const SNAPSHOT_RULES = {
  week: { every: 7 * DAY, keep: 4 },
  month: { every: 30 * DAY, keep: 3 },
  before: { keep: 1 }, // состояние перед восстановлением
};

export function dueKinds(snapshots, now) {
  return ['week', 'month'].filter((kind) => {
    const times = snapshots.filter((s) => s.kind === kind).map((s) => s.at);
    return !times.length || now - Math.max(...times) >= SNAPSHOT_RULES[kind].every;
  });
}

// Какие старые копии удалить. Вызывать только после того, как новая записана.
export function extraSnapshots(snapshots) {
  return Object.entries(SNAPSHOT_RULES).flatMap(([kind, { keep }]) =>
    snapshots.filter((s) => s.kind === kind).sort((a, b) => b.at - a.at).slice(keep));
}

export const backupOverdue = (lastBackupAt, now) => !lastBackupAt || now - lastBackupAt >= 7 * DAY;
