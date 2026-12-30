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

// Кому можно быть должным: банки, Отбасы, другое или человек.
export const LENDERS = [
  ...BANKS.filter((b) => b.id !== 'cash'),
  { id: 'otbasy', name: 'Отбасы банк', color: '#10b5b0' },
  { id: 'other', name: 'Другая организация', color: '#8b8b93' },
  { id: 'person', name: 'Человек', color: '#e0569b' },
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

// Операции: expense — расход, income — доход, transfer — перевод или обмен между своими,
// adjust — поправка при сверке (amount может быть отрицательным).
// Операции раньше даты начального остатка его не меняют: они в нём уже учтены.
export function balance(account, operations) {
  let sum = account.initial;
  for (const o of operations) {
    if (o.date < account.startDate) continue;
    if (o.accountId === account.id) sum += ['income', 'adjust', 'collect'].includes(o.kind) ? o.amount : -o.amount;
    if (o.kind === 'transfer' && o.toAccountId === account.id) sum += o.toAmount;
  }
  return sum;
}

// Тенге и доллары никогда не складываются вместе.
export function totals(accounts, operations = []) {
  const sum = {};
  for (const a of accounts) sum[a.currency] = (sum[a.currency] ?? 0) + balance(a, operations);
  return sum;
}

// Расходы за месяц «2026-12» по разделам. Переводы и поправки расходами не считаются.
export function spending(data, month) {
  const currency = Object.fromEntries(data.accounts.map((a) => [a.id, a.currency]));
  const result = {};
  for (const o of data.operations) {
    if (o.kind !== 'expense' || !o.date.startsWith(month)) continue;
    const row = (result[o.category] ??= {});
    const c = currency[o.accountId];
    row[c] = (row[c] ?? 0) + o.amount;
  }
  return result;
}

// ---------- Долги ----------
// direction: owe — я должен, owed — мне должны. amount — остаток на момент записи.
// Платежи: repay — я плачу, collect — мне возвращают. Расходом и доходом они не считаются.
export function debtLeft(debt, operations) {
  return operations.reduce((left, o) => (o.debtId === debt.id && o.date >= (debt.since ?? '') ? left - o.amount : left), debt.amount);
}

export function debtTotals(debts, operations, direction) {
  const sum = {};
  for (const d of debts) {
    const left = Math.max(debtLeft(d, operations), 0);
    if (d.direction === direction && left) sum[d.currency] = (sum[d.currency] ?? 0) + left;
  }
  return sum;
}

// Тот же день следующего месяца; если такого дня нет — последний день месяца.
export function nextMonth(date, day = Number(date.slice(8))) {
  const [y, m] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(day, last))).toISOString().slice(0, 10);
}

// Что заработано у брокера: сколько стоит сейчас плюс дивиденды минус комиссии и вложенное.
export const brokerResult = (b) => b.value + b.dividends - b.fees - b.invested;

export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);

// ---------- Разделы (категории) ----------

export const CATEGORIES = ['Продукты', 'Кафе', 'Такси', 'Транспорт', 'Билеты', 'Отель',
  'Дом и связь', 'Здоровье', 'Одежда', 'Развлечения', 'Подписки',
  'Кофе', 'Маркетплейсы', 'Красота', 'Спорт', 'Учёба', 'Подарки',
  'Переводы людям', 'Кредиты', 'Комиссии', 'Другое'];

// Свои разделы пользователя стоят перед «Другое».
export const categoriesOf = (data) => [...CATEGORIES.slice(0, -1), ...(data.custom ?? []), 'Другое'];

// Порядок важен: «яндекс еда» должна проверяться раньше «яндекс go».
const KEYWORDS = [
  ['Кофе', ['coffee', 'кофе']],
  ['Маркетплейсы', ['ozon', 'озон', 'kaspi.kz', 'wildberries', 'aliexpress']],
  ['Спорт', ['спорт', 'фитнес', 'fitness', 'gym']],
  ['Красота', ['барбер', 'barber', 'beauty', 'салон красоты', 'космет']],
  ['Учёба', ['skillshare', 'coursera', 'udemy', 'academy', 'курсы', 'школ']],
  ['Подарки', ['цветы', 'flower', 'подар']],
  ['Кафе', ['кафе', 'cafe', 'ресторан', 'restaurant', 'glovo', 'wolt', 'яндекс еда', 'yandex eda', 'донер', 'askhana', 'асхана', 'popeyes', 'пицц', 'pizza', 'burger', 'бургер', 'kfc', 'столов']],
  ['Такси', ['такси', 'taxi', 'yandex go', 'yandex.go', 'яндекс go', 'indrive', 'indriver', 'uber']],
  ['Транспорт', ['автобус', 'onay', 'метро', 'бензин', 'азс', 'helios', 'qazaq oil', 'azs', 'metro', 'парков']],
  ['Билеты', ['билет', 'air astana', 'airastana', 'flyarystan', 'aviata', 'kaspi travel', 'авиа', 'жд ', 'railways']],
  ['Отель', ['отель', 'hotel', 'гостиниц', 'хостел', 'hostel', 'booking', 'airbnb']],
  ['Продукты', ['продукт', 'magnum', 'магнум', 'small', 'супермаркет', 'гастроном', 'supermarket', 'минимаркет', 'galmart', 'анвар', 'рынок']],
  ['Дом и связь', ['beeline', 'билайн', 'kcell', 'tele2', 'activ', 'altel', 'интернет', 'коммунал', 'izi', 'транстелеком', 'казахтелеком', 'қазақтелеком', 'ерц', 'qazaqgaz', 'аренда', 'квартплат']],
  ['Здоровье', ['аптека', 'pharm', 'клиник', 'стоматолог', 'врач', 'анализ']],
  ['Одежда', ['одежд', 'обув', 'zara', 'lc waikiki', 'waikiki']],
  ['Развлечения', ['кино', 'kinopark', 'chaplin', 'боулинг', 'steam', 'playstation']],
  ['Подписки', ['подписк', 'netflix', 'spotify', 'youtube', 'icloud', 'apple.com']],
];

export const normalizeTitle = (title) => String(title).toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();

// Сначала то, что пользователь выбирал сам, потом словарь. Непонятно → null.
export function guessCategory(title, rules = {}) {
  const t = normalizeTitle(title);
  if (!t) return null;
  if (Object.hasOwn(rules, t)) return rules[t];
  const padded = ` ${t} `;
  const hit = KEYWORDS.find(([, words]) => words.some((w) =>
    new RegExp(`[^a-zа-я]${w.replace('.', '\\.')}`).test(padded)));
  return hit ? hit[0] : null;
}

// Запоминаем выбор, только если словарь сам бы так не решил.
export function learn(rules, title, category) {
  const t = normalizeTitle(title);
  const next = { ...rules };
  if (!t) return next;
  delete next[t];
  if (guessCategory(t) !== category) next[t] = category;
  return next;
}

// ---------- Данные ----------

export const SCHEMA = 3; // версия устройства записей

export function emptyData() {
  return { schema: SCHEMA, accounts: [], operations: [], rules: {}, debts: [] };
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
