// Экраны приложения.
import {
  BANKS, CURRENCIES, parseMoney, formatMoney, totals, emptyData,
  newKey, seal, openWithPassword, openWithLock, parseBackup, backupOverdue,
  balance, spending, guessCategory, learn, categoriesOf, SCHEMA,
  LENDERS, debtLeft, debtTotals, nextMonth, daysBetween, brokerResult,
} from './core.js';
import * as store from './store.js';
import { advise, limitState, staleStatements, TONES } from './advice.js';
import { parseStatement, planImport } from './statements.js';
import { faceSupported, createFace, finishFace, facePassword } from './face.js';
import { paymentList, dueLabel, monthReport } from './plans.js';
import { parseNotifications, planNotifications } from './notifications.js';

const root = document.getElementById('root');
const LOCK_AFTER = 2 * 60_000;

// Пока приложение заперто, здесь пусто.
let session = null; // { data, lock, envelope }
let lastBackupAt = null;
let view = { name: 'home' };
let hidden = false; // суммы скрыты

// ---------- Помощники ----------

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}
const bankOf = (id) => BANKS.find((b) => b.id === id);
const dot = (id) => h('span', { class: 'dot', style: `background:${bankOf(id).color}`, title: bankOf(id).name });
const dateRu = (value) => new Date(typeof value === 'string' ? `${value}T00:00` : value).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const hint = (text) => h('p', { class: 'hint' }, '💡 ' + text);
const field = (label, input) => h('label', { class: 'field' }, h('span', {}, label), input);
const passwordInput = (name, auto) => h('input', { type: 'password', name, autocomplete: auto, required: true });

// Окно поверх экрана. Кнопки: [{ text, class, run }]
function dialog(title, body, buttons) {
  const el = h('dialog', {}, h('h2', {}, title), body,
    h('div', { class: 'buttons' }, buttons.map((b) =>
      h('button', { type: 'button', class: b.class ?? '', onclick: () => { el.dismiss(); b.run?.(); } }, b.text))));
  // Убираем окно сразу, не дожидаясь события браузера.
  el.dismiss = () => { el.close(); el.remove(); };
  el.addEventListener('close', () => el.remove()); // клавиша Esc
  document.body.append(el);
  el.showModal();
  return el;
}
const notice = (title, text) => dialog(title, h('p', {}, text), [{ text: 'Понятно', class: 'primary' }]);
const confirmBox = (title, text, yes, run) =>
  dialog(title, h('p', {}, text), [{ text: 'Отмена' }, { text: yes, class: 'danger', run }]);

// Форма: ошибка показывается под полями, кнопка не нажимается дважды.
function form(fields, submitText, onSubmit) {
  const error = h('p', { class: 'error', role: 'alert' });
  const button = h('button', { type: 'submit', class: 'primary' }, submitText);
  return h('form', {
    novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      error.textContent = '';
      button.disabled = true;
      try { await onSubmit(new FormData(e.target)); }
      catch (err) { error.textContent = err.message; }
      button.disabled = false;
    },
  }, fields, error, button);
}

// ---------- Значки ----------

const ICONS = {
  plus: 'M12 5v14M5 12h14',
  save: 'M12 4v11m-5-5 5 5 5-5M5 20h14',
  restore: 'M4 12a8 8 0 1 0 2.5-5.8M4 4v5h5M12 8v4l3 2',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z',
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  back: 'M19 12H5m6-6-6 6 6 6',
  next: 'M5 12h14m-6-6 6 6-6 6',
  refresh: 'M20 11a8 8 0 0 0-14.5-4M4 4v4h4M4 13a8 8 0 0 0 14.5 4M20 20v-4h-4',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zm10-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  wallet: 'M4 7h14a2 2 0 0 1 2 2v9H4zM4 7V5h12v2M15 13h2',
  debt: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  chart: 'M4 20h16M6 16v-4m6 4V5m6 11V9',
  calendar: 'M5 6h14v14H5zM5 10h14M9 4v4m6-4v4',
  target: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm0 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm0 3.5v1',
  eyeOff: 'M3 10c2 3 5 5 9 5s7-2 9-5M6 14l-2 3m8-2v4m6-5 2 3',
};
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}
const roundButton = (name, label, onclick) =>
  h('button', { type: 'button', class: 'round', 'aria-label': label, title: label, onclick }, icon(name));
// ---------- Сохранение ----------

// Сначала пишем в телефон, и только если получилось — меняем то, что на экране.
async function save(data) {
  const envelope = await seal(data, session.lock);
  await store.set('vault', envelope);
  session.data = data;
  session.envelope = envelope;
}

async function enter(data, lock, envelope) {
  session = { data, lock, envelope };
  view = { name: 'home' };
  hidden = (await store.get('hidden')) ?? false;
  lastBackupAt = (await store.get('lastBackupAt')) ?? null;
  faceOn = !!(await store.get('face'));
  let warning = null;
  if (data.accounts.length) {
    try { await store.autoSnapshots(envelope, lock, Date.now()); }
    catch { warning = 'Не получилось сделать автокопию. Старые копии целы. Проверьте, есть ли свободное место в телефоне.'; }
  }
  navigator.storage?.persist?.();
  render();
  if (warning) notice('Автокопия не сделана', warning);
  else if (data.accounts.length && backupOverdue(lastBackupAt, Date.now())) {
    dialog('Пора сохранить копию', h('p', {}, lastBackupAt ? `Последняя копия: ${dateRu(lastBackupAt)}.` : 'Вы ещё ни разу не сохраняли копию.'),
      [{ text: 'Позже' }, { text: 'Сохранить копию', class: 'primary', run: saveCopy }]);
  }
}

function lockApp() {
  session = null;
  document.querySelectorAll('dialog').forEach((d) => d.remove());
  start();
}

// ---------- Face ID ----------

let faceOn = false;

async function saveFace(face, password) {
  await store.set('face', await finishFace(face, password));
  faceOn = true;
  render();
  notice('Face ID включён', 'В следующий раз нажмите «Войти по Face ID». Пароль всё равно не забывайте: он нужен для копий.');
}

const faceError = (e) => (e.name === 'NotAllowedError' ? 'Face ID отменён.' : e.message);

async function toggleFace() {
  if (faceOn) {
    await store.set('face', null);
    faceOn = false;
    render();
    return;
  }
  const box = dialog('Включить Face ID', h('div', {},
    h('p', {}, 'Открыть записи сможет тот, кто проходит Face ID или знает код вашего iPhone.'),
    form(field('Ваш пароль Qalta', passwordInput('password', 'current-password')), 'Включить', async (f) => {
      const password = f.get('password');
      await openWithPassword(session.envelope, password); // проверяем, что пароль верный
      let face;
      try { face = await createFace(); } catch (e) { throw new Error(faceError(e)); }
      box.dismiss();
      if (face.secret) return saveFace(face, password).catch((e) => notice('Face ID не включён', faceError(e)));
      // iPhone просит второе нажатие, чтобы показать Face ID ещё раз.
      const again = dialog('Остался один шаг', h('button', { type: 'button', class: 'primary wide', onclick: async () => {
        again.dismiss();
        try { await saveFace(face, password); } catch (e) { notice('Face ID не включён', faceError(e)); }
      } }, 'Подтвердить Face ID'), [{ text: 'Отмена' }]);
    })), [{ text: 'Отмена' }]);
}

// ---------- Копия в «Файлы» и восстановление ----------

async function saveCopy() {
  const file = new File([JSON.stringify(session.envelope)], 'Qalta-копия.json', { type: 'application/json' });
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] }); // на iPhone: «Сохранить в Файлы»
      markSaved();
    } else {
      const url = URL.createObjectURL(file);
      h('a', { href: url, download: file.name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      markSaved();
    }
  } catch (e) {
    if (e.name !== 'AbortError') notice('Копия не сохранена', 'Телефон не смог сохранить файл. Попробуйте ещё раз.');
  }
}

async function markSaved() {
  lastBackupAt = Date.now();
  await store.set('lastBackupAt', lastBackupAt);
  if (session) render();
}

const summary = (data, at) => `${dateRu(at)}, счетов: ${data.accounts.length}, операций: ${data.operations.length}`;

// Заменяет текущие данные копией. Всегда спрашивает подтверждение.
function confirmRestore(envelope, data, lock) {
  const apply = async () => {
    try {
      if (session) await store.addSnapshot('before', session.envelope, session.lock, Date.now());
      await store.set('vault', envelope);
      await store.set('face', null);
      await enter(data, lock, envelope);
    } catch (e) { notice('Не получилось восстановить', e.message); }
  };
  const now = session ? `Сейчас в приложении счетов: ${session.data.accounts.length}, операций: ${session.data.operations.length}. ` : '';
  confirmBox('Заменить данные копией?',
    `В копии: ${summary(data, envelope.savedAt)}. ${now}`
    + (session ? 'Текущие данные заменятся. Перед этим они сохранятся в автокопиях. ' : '')
    + 'Открывать приложение нужно будет паролем этой копии.',
    'Заменить', apply);
}

function askPassword(envelope) {
  const box = dialog('Пароль этой копии', form(
    field('Пароль', passwordInput('password', 'current-password')),
    'Открыть копию',
    async (f) => {
      const { data, lock } = await openWithPassword(envelope, f.get('password'));
      box.dismiss();
      confirmRestore(envelope, data, lock);
    }), [{ text: 'Отмена' }]);
}

function filePicker() {
  const input = h('input', {
    type: 'file', accept: '.json,application/json', class: 'file',
    onchange: async () => {
      const file = input.files[0];
      input.value = '';
      if (!file) return;
      try { askPassword(parseBackup(await file.text())); }
      catch (e) { notice('Не получилось', e.message); }
    },
  });
  return h('label', { class: 'button' }, 'Восстановить из файла', input);
}

// ---------- Вход ----------

function setupScreen() {
  return h('main', { class: 'entry' },
    h('h1', {}, 'Qalta'),
    h('p', {}, 'Придумайте пароль. Им шифруются ваши записи.'),
    h('p', { class: 'warn' }, 'Забытый пароль восстановить нельзя. Запишите его в надёжном месте.'),
    form([
      field('Пароль (не короче 3 знаков)', passwordInput('a', 'new-password')),
      field('Пароль ещё раз', passwordInput('b', 'new-password')),
    ], 'Создать', async (f) => {
      if (f.get('a').length < 3) throw new Error('Пароль слишком короткий.');
      if (f.get('a') !== f.get('b')) throw new Error('Пароли не совпадают.');
      const lock = await newKey(f.get('a'));
      const data = emptyData();
      const envelope = await seal(data, lock);
      await store.set('vault', envelope);
      await enter(data, lock, envelope);
    }),
    filePicker(),
    hint('Здесь создаётся пароль. Если у вас уже есть файл копии, нажмите «Восстановить из файла».'));
}

function unlockScreen(envelope, face) {
  const error = h('p', { class: 'warn', role: 'alert' });
  const byFace = face && faceSupported() && h('button', { type: 'button', class: 'primary wide', onclick: async () => {
    error.textContent = '';
    try {
      const password = await facePassword(face);
      const { data, lock } = await openWithPassword(envelope, password);
      await enter(data, lock, envelope);
    } catch (e) {
      error.textContent = e.name === 'NotAllowedError' ? 'Face ID отменён. Можно войти паролем.' : 'Face ID не подошёл. Войдите паролем и включите Face ID заново.';
    }
  } }, 'Войти по Face ID');
  return h('main', { class: 'entry' },
    h('h1', {}, 'Qalta'),
    byFace, byFace && error,
    form(field('Пароль', passwordInput('password', 'current-password')), 'Войти', async (f) => {
      const { data, lock } = await openWithPassword(envelope, f.get('password'));
      await enter(data, lock, envelope);
    }),
    hint(byFace ? 'Нажмите «Войти по Face ID» или введите пароль.' : 'Введите свой пароль, чтобы открыть записи.'));
}

// ---------- Общее для экранов ----------

const money = (minor, currency) => (hidden ? `•••\u00a0${CURRENCIES[currency]}` : formatMoney(minor, currency));
const sumText = (sum) => Object.entries(sum).map(([c, v]) => money(v, c)).join(' · ') || money(0, 'KZT');
const accountById = (id) => session.data.accounts.find((a) => a.id === id);
const accountName = (a) => bankOf(a.bank).name + (a.name ? ` · ${a.name}` : '') + (a.currency === 'USD' ? ' $' : '');
const amountText = (minor) => (minor == null ? '' : formatMoney(minor, 'KZT').replace(/[^\d,−]/g, ''));
const select = (name, options, value) => h('select', { name },
  options.map(([v, text]) => h('option', { value: v, selected: v === value }, text)));

function go(next) {
  view = next;
  render();
  window.scrollTo(0, 0);
}

function readAmount(text, { zero = false, negative = false } = {}) {
  const amount = parseMoney(text || '');
  if (amount === null || (!negative && amount < 0) || (!zero && amount === 0)) {
    throw new Error('Напишите сумму числом, например 1500 или 120,50.');
  }
  return amount;
}

function noCardNumber(text) {
  if (/\d(?:[ -]?\d){11,}/.test(text)) throw new Error('Не пишите сюда номер карты или счёта.');
  return text;
}

async function toggleHidden() {
  hidden = !hidden;
  render();
  await store.set('hidden', hidden);
}

const header = (title, back) => h('header', { 'data-back': back ? JSON.stringify(back) : null },
  back && roundButton('back', 'Назад', () => go(back)),
  h('h1', {}, title),
  title === 'Qalta' && roundButton('more', 'Ещё', () => go({ name: 'more' })),
  roundButton(hidden ? 'eyeOff' : 'eye', hidden ? 'Показать суммы' : 'Скрыть суммы', toggleHidden),
  roundButton('lock', 'Запереть приложение', lockApp));

// Для одной руки: те же кнопки выезжают снизу по повторному нажатию на «Главная».
function quickMenu() {
  const item = (text, run) => h('button', { type: 'button', class: 'wide', onclick: () => { box.dismiss(); run(); } }, text);
  const box = dialog('Быстрые действия', h('div', {},
    item(hidden ? 'Показать суммы' : 'Скрыть суммы', toggleHidden),
    item('Запереть', lockApp),
    item('Ещё: лимиты, отчёт, копии', () => go({ name: 'more' })),
  ), [{ text: 'Отмена' }]);
}

// Свайп от левого края — назад.
let edge = null;
document.addEventListener('touchstart', (e) => {
  const t = e.touches[0];
  edge = session && e.touches.length === 1 && t.clientX < 28 && !document.querySelector('dialog') ? { x: t.clientX, y: t.clientY } : null;
}, { passive: true });
document.addEventListener('touchend', (e) => {
  const t = e.changedTouches[0];
  const back = document.querySelector('main header')?.dataset.back;
  if (edge && back && t.clientX - edge.x > 70 && Math.abs(t.clientY - edge.y) < 60) go(JSON.parse(back));
  edge = null;
}, { passive: true });

// Сколько это было в валюте покупки. Списано всегда то, что в тенге.
const FX_SIGN = { USD: '$', CNY: '¥', RUB: '₽', EUR: '€' };
const originalText = (o) => o.original
  && `${hidden ? '•••' : formatMoney(o.original.amount, 'KZT').replace(/\s?₸/, '')} ${FX_SIGN[o.original.currency] ?? o.original.currency}`;

// Строка операции: точка банка, название, дата, сумма.
function operationRow(o) {
  const from = accountById(o.accountId);
  const to = o.kind === 'transfer' ? accountById(o.toAccountId) : null;
  const debt = o.debtId ? debtById(o.debtId) : null;
  const sign = o.kind === 'expense' || o.kind === 'repay' || (o.kind === 'adjust' && o.amount < 0) ? '−' : o.kind === 'transfer' ? '' : '+';
  const title = o.kind === 'transfer' ? `${accountName(from)} → ${accountName(to)}`
    : o.kind === 'adjust' ? 'Сверка остатка' : debt ? `${o.kind === 'repay' ? 'Платёж' : 'Вернули'}: ${debtName(debt)}` : o.title || o.category || 'Доход';
  return h('li', {}, h('button', { type: 'button', class: 'op', onclick: () => operationForm(o) },
    h('span', { class: 'dots' }, dot(from.bank), to && dot(to.bank)),
    h('span', { class: 'grow' }, h('b', {}, title), h('small', {}, [dateRu(o.date), o.time, accountName(from), originalText(o)].filter(Boolean).join(' · '))),
    h('strong', { class: o.kind === 'income' || o.kind === 'collect' ? 'plus' : '' }, sign + money(Math.abs(o.amount), from.currency))));
}

const newestFirst = (list) => [...list].reverse().sort((a, b) => b.date.localeCompare(a.date));

// ---------- Новая операция и исправление ----------

function operationForm(op) {
  const { accounts } = session.data;
  if (!accounts.length) return accountForm();
  if (op?.kind === 'adjust') {
    return confirmBox('Удалить поправку?', `Поправка при сверке от ${dateRu(op.date)}. Остаток пересчитается.`, 'Удалить', () => removeOperation(op));
  }
  if (op?.debtId) {
    return confirmBox('Удалить платёж?', `Платёж от ${dateRu(op.date)}. Долг и остаток на счёте пересчитаются.`, 'Удалить', () => removeOperation(op));
  }
  const cash = accounts.find((a) => a.bank === 'cash');
  const options = accounts.map((a) => [a.id, accountName(a)]);
  const kind = select('kind', [['expense', 'Расход'], ['income', 'Доход'], ['transfer', 'Перевод или обмен']], op?.kind ?? 'expense');
  const from = select('accountId', options, op?.accountId ?? view.account ?? (cash ?? accounts[0]).id);
  const to = select('toAccountId', options, op?.toAccountId ?? accounts.find((a) => a.id !== from.value)?.id);
  const title = h('input', { name: 'title', value: op?.title ?? '', maxlength: 60, placeholder: 'Например: такси' });
  const category = select('category', [['', 'Выберите раздел'], ...categoriesOf(session.data).map((c) => [c, c])], op?.category ?? view.category ?? '');
  let chosen = Boolean(op?.category);
  category.addEventListener('change', () => { chosen = true; });
  title.addEventListener('input', () => {
    if (!chosen) category.value = guessCategory(title.value, session.data.rules) ?? view.category ?? '';
  });

  const toBox = field('Куда', to);
  const received = field('Сколько получили (в другой валюте)', h('input', { name: 'toAmount', inputmode: 'decimal', value: amountText(op?.toAmount) }));
  const titleBox = field('Название (можно не писать)', title);
  const categoryBox = field('Раздел', category);
  const sync = () => {
    const isTransfer = kind.value === 'transfer';
    toBox.hidden = !isTransfer;
    received.hidden = !isTransfer || accountById(from.value).currency === accountById(to.value)?.currency;
    titleBox.hidden = isTransfer;
    categoryBox.hidden = kind.value !== 'expense';
  };
  [kind, from, to].forEach((el) => el.addEventListener('change', sync));
  sync();

  const box = dialog(op ? 'Операция' : 'Новая операция', h('div', {},
    op?.original && h('p', { class: 'fx' }, `Покупка в валюте: ${originalText(op)}. Списано: ${money(op.amount, accountById(op.accountId).currency)}.`),
    form([
      field('Что это', kind),
      field('Сумма', h('input', { name: 'amount', inputmode: 'decimal', value: amountText(op?.amount), placeholder: '0' })),
      field('Счёт (наличные тоже здесь)', from),
      toBox, received, titleBox, categoryBox,
      field('Дата', h('input', { type: 'date', name: 'date', value: op?.date ?? today(), required: true })),
    ], 'Сохранить', async () => {
      const value = (name) => box.querySelector(`[name=${name}]`).value;
      const next = { id: op?.id ?? crypto.randomUUID(), kind: kind.value, accountId: from.value, amount: readAmount(value('amount')), date: value('date') };
      if (!next.date) throw new Error('Укажите дату.');
      if (op?.time) next.time = op.time;
      if (op?.original && op.amount === next.amount) next.original = op.original;
      let { rules = {} } = session.data;
      if (next.kind === 'transfer') {
        const target = accountById(to.value);
        if (!target || target.id === from.value) throw new Error('Выберите другой счёт, куда переводите.');
        next.toAccountId = target.id;
        next.toAmount = target.currency === accountById(from.value).currency ? next.amount : readAmount(value('toAmount'));
      } else {
        next.title = noCardNumber(title.value.trim());
        if (next.kind === 'expense') {
          if (!category.value) throw new Error('Выберите раздел. Для этого названия я запомню его.');
          next.category = category.value;
          rules = learn(rules, next.title, next.category);
        }
      }
      const operations = op
        ? session.data.operations.map((o) => (o.id === op.id ? next : o))
        : [...session.data.operations, next];
      await save({ ...session.data, schema: SCHEMA, operations, rules });
      box.dismiss();
      render();
      const early = [accountById(next.accountId), accountById(next.toAccountId)].find((a) => a && next.date < a.startDate);
      if (early) notice('Остаток не изменился', `Дата раньше, чем начальный остаток счёта «${accountName(early)}» (${dateRu(early.startDate)}). Считается, что эта сумма в нём уже учтена.`);
    }),
    op && h('button', {
      type: 'button', class: 'danger wide',
      onclick: () => confirmBox('Удалить операцию?', 'Остаток пересчитается.', 'Удалить', async () => { await removeOperation(op); box.dismiss(); }),
    }, 'Удалить операцию'),
  ), [{ text: 'Отмена' }]);
}

async function removeOperation(op) {
  try {
    const operations = session.data.operations.filter((o) => o.id !== op.id);
    // Платёж по долгу удалён — возвращаем прежнюю дату платежа.
    const debts = (session.data.debts ?? []).map((d) => (d.id === op.debtId && op.prevDue ? { ...d, nextDate: op.prevDue } : d));
    await save({ ...session.data, operations, debts });
    render();
  } catch (e) { notice('Не удалено', e.message); }
}

// ---------- Главный экран ----------

const monthName = (month) => new Date(`${month}-01T00:00`).toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }).replace(' г.', '');
function shiftMonth(month, step) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + step, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function debtCard() {
  const { debts = [], operations } = session.data;
  const soon = debts.filter((d) => d.direction === 'owe' && dueText(d)?.urgent)
    .sort((a, b) => a.nextDate.localeCompare(b.nextDate))[0];
  return h('button', { type: 'button', class: 'card balance', onclick: () => go({ name: 'debts' }) },
    h('span', {}, 'Осталось долгов  ›'),
    h('strong', {}, sumText(debtTotals(debts, operations, 'owe'))),
    soon && h('small', { class: 'late' }, `${debtName(soon)}. ${dueText(soon).text}`));
}

function homeScreen() {
  const { accounts, operations } = session.data;
  const sum = totals(accounts, operations);
  const month = view.month ?? today().slice(0, 7);
  const byName = spending(session.data, month);
  const limits = session.data.limits ?? {};
  // Разделы с тратами и разделы с лимитом, даже если трат ещё нет.
  const spent = [...new Set([...Object.keys(byName), ...Object.keys(limits)])]
    .map((name) => [name, byName[name] ?? {}])
    .sort(([, a], [, b]) => (b.KZT ?? 0) - (a.KZT ?? 0) || (b.USD ?? 0) - (a.USD ?? 0));
  const recent = newestFirst(operations).slice(0, 5);
  const overdue = backupOverdue(lastBackupAt, Date.now());
  const stale = staleStatements(session.data, today());
  const status = advise(session.data, month, today(), (v) => money(v, 'KZT'));
  return [
    header('Qalta'),
    h('div', { class: 'have' },
      h('button', { type: 'button', class: 'card balance', onclick: () => go({ name: 'accounts' }) },
        h('span', {}, 'У меня есть  ›'),
        (Object.keys(sum).length ? Object.entries(sum) : [['KZT', 0]]).map(([c, v]) => h('strong', {}, money(v, c)))),
      statusFace(month, status.level)),
    view.advice && statusPanel(month, status.level, status.items),
    dueCard(),
    debtCard(),
    h('button', { type: 'button', class: 'primary wide with-icon', onclick: updateMenu }, icon('refresh'), 'Обновить'),
    stale.length > 0 && h('button', { type: 'button', class: 'remind', onclick: statementMenu },
      h('b', {}, 'Пора загрузить выписки'),
      h('small', {}, `${stale.map((id) => bankOf(id).name).join(', ')}: не загружались неделю или ни разу`)),
    h('p', { class: overdue ? 'backup-date late' : 'backup-date' },
      lastBackupAt ? `Последняя копия: ${dateRu(lastBackupAt)}` : 'Копия ещё не сохранялась'),
    h('div', { class: 'month' },
      roundButton('back', 'Предыдущий месяц', () => go({ name: 'home', month: shiftMonth(month, -1) })),
      h('h2', {}, `Расходы: ${monthName(month)}`),
      roundButton('next', 'Следующий месяц', () => go({ name: 'home', month: shiftMonth(month, 1) }))),
    h('button', { type: 'button', class: 'wide', onclick: () => go({ name: 'report', month }) }, 'Отчёт за месяц'),
    spent.length === 0 && h('p', { class: 'empty' }, 'Расходов за этот месяц нет.'),
    h('ul', { class: 'list' }, spent.map(([name, value]) =>
      h('li', {}, h('button', { type: 'button', class: 'row', onclick: () => go({ name: 'category', category: name, month }) },
        h('span', { class: 'grow' }, h('b', {}, name), limits[name] && limitBar(value.KZT ?? 0, limits[name])),
        h('strong', {}, sumText(value)), h('span', {}, '›'))))),
    h('button', { type: 'button', class: 'wide', onclick: () => go({ name: 'limits' }) }, 'Лимиты и свои разделы'),
    recent.length > 0 && [h('h2', {}, 'Последние операции'), h('ul', { class: 'ops' }, recent.map(operationRow))],
    hint('«+» внизу — записать расход вручную или загрузить выписку банка. Нажмите «У меня есть», чтобы увидеть счета, или раздел, чтобы увидеть траты.'),
  ];
}

function categoryScreen() {
  const list = newestFirst(session.data.operations.filter((o) =>
    o.kind === 'expense' && o.category === view.category && o.date.startsWith(view.month)));
  return [
    header(view.category, { name: 'home', month: view.month }),
    h('section', { class: 'balance' }, h('span', {}, `Потрачено: ${monthName(view.month)}`),
      h('strong', {}, sumText(spending(session.data, view.month)[view.category] ?? {}))),
    session.data.limits?.[view.category] && limitBar(spending(session.data, view.month)[view.category]?.KZT ?? 0, session.data.limits[view.category]),
    h('ul', { class: 'ops' }, list.map(operationRow)),
    hint('Нажмите на трату, чтобы исправить раздел, сумму или удалить. Исправленный раздел запомнится.'),
  ];
}

// ---------- Счета ----------

function accountForm(account) {
  const preview = h('span', {}, dot(account?.bank ?? 'kaspi'));
  const bank = select('bank', BANKS.map((b) => [b.id, b.name]), account?.bank ?? 'kaspi');
  bank.addEventListener('change', () => preview.replaceChildren(dot(bank.value)));
  const used = account && session.data.operations.some((o) => o.accountId === account.id || o.toAccountId === account.id);

  const box = dialog(account ? 'Счёт' : 'Новый счёт', h('div', {},
    form([
      field('Банк', h('span', { class: 'with-dot' }, preview, bank)),
      field('Валюта', select('currency', Object.keys(CURRENCIES).map((c) => [c, `${c} ${CURRENCIES[c]}`]), account?.currency ?? 'KZT')),
      field('Название (можно не писать)', h('input', { name: 'name', value: account?.name ?? '', maxlength: 40, placeholder: 'Например: зарплатный' })),
      field('Начальный остаток', h('input', { name: 'initial', value: amountText(account?.initial), inputmode: 'decimal', placeholder: '0' })),
      field('Дата, на которую этот остаток', h('input', { type: 'date', name: 'startDate', value: account?.startDate ?? today(), required: true })),
    ], 'Сохранить', async (f) => {
      const amount = readAmount(f.get('initial') || '0', { zero: true, negative: true });
      if (!f.get('startDate')) throw new Error('Укажите дату.');
      if (used && f.get('currency') !== account.currency) throw new Error('У счёта уже есть операции, поэтому валюту менять нельзя.');
      const next = {
        id: account?.id ?? crypto.randomUUID(),
        bank: f.get('bank'), currency: f.get('currency'), name: noCardNumber(f.get('name').trim()),
        initial: amount, startDate: f.get('startDate'),
      };
      const accounts = account
        ? session.data.accounts.map((a) => (a.id === account.id ? next : a))
        : [...session.data.accounts, next];
      await save({ ...session.data, accounts });
      box.dismiss();
      render();
    }),
    account && h('button', {
      type: 'button', class: 'danger wide',
      onclick: () => {
        if (used) return notice('Счёт не удалён', 'По нему есть операции. Сначала удалите их.');
        confirmBox('Удалить счёт?', `${accountName(account)} исчезнет из списка.`, 'Удалить', async () => {
          try {
            await save({ ...session.data, accounts: session.data.accounts.filter((a) => a.id !== account.id) });
            box.dismiss();
            go({ name: 'accounts' });
          } catch (e) { notice('Не удалено', e.message); }
        });
      },
    }, 'Удалить счёт'),
  ), [{ text: 'Отмена' }]);
}

function reconcileForm(account) {
  const current = balance(account, session.data.operations);
  const box = dialog('Сверка остатка', h('div', {},
    h('p', {}, `По записям на счёте ${formatMoney(current, account.currency)}. Напишите, сколько там на самом деле.`),
    form(field('На самом деле', h('input', { name: 'real', inputmode: 'decimal' })), 'Сверить', async (f) => {
      const diff = readAmount(f.get('real'), { zero: true, negative: true }) - current;
      if (!diff) { box.dismiss(); return notice('Всё сходится', 'Поправка не нужна.'); }
      if (today() < account.startDate) throw new Error('Дата начального остатка ещё не наступила. Исправьте её в счёте.');
      const op = { id: crypto.randomUUID(), kind: 'adjust', accountId: account.id, amount: diff, date: today() };
      await save({ ...session.data, operations: [...session.data.operations, op] });
      box.dismiss();
      render();
    })), [{ text: 'Отмена' }]);
}

function accountsScreen() {
  const { accounts, operations } = session.data;
  const order = (a) => BANKS.findIndex((b) => b.id === a.bank);
  return [
    header('Счета', { name: 'home' }),
    h('section', { class: 'balance' }, h('span', {}, 'У меня есть'),
      h('strong', {}, sumText(totals(accounts, operations)))),
    accounts.length === 0 && h('p', { class: 'empty' }, 'Пока нет ни одного счёта.'),
    h('ul', { class: 'wallets' }, [...accounts].sort((a, b) => order(a) - order(b)).map((a) =>
      h('li', {}, h('button', { type: 'button', class: `wallet ${a.bank}`, style: `--bank:${bankOf(a.bank).color}`, onclick: () => go({ name: 'account', account: a.id }) },
        h('span', { class: 'front' },
          dot(a.bank),
          h('span', {}, accountName(a)),
          h('strong', {}, money(balance(a, operations), a.currency))))))),
    h('button', { type: 'button', class: 'wide', onclick: () => accountForm() }, '+ Добавить счёт'),
    hint('Здесь видно, где лежат деньги. Наличные — тоже счёт. Нажмите на карточку, чтобы увидеть операции и сверить остаток.'),
  ];
}

function accountScreen() {
  const account = accountById(view.account);
  const { operations } = session.data;
  const list = newestFirst(operations.filter((o) => o.accountId === account.id || o.toAccountId === account.id));
  return [
    header(accountName(account), { name: 'accounts' }),
    h('section', { class: 'balance' }, h('span', { class: 'with-dot' }, dot(account.bank), 'Остаток'),
      h('strong', {}, money(balance(account, operations), account.currency)),
      h('small', {}, `Начальный: ${money(account.initial, account.currency)} на ${dateRu(account.startDate)}`)),
    h('div', { class: 'buttons' },
      h('button', { type: 'button', onclick: () => reconcileForm(account) }, 'Сверить остаток'),
      h('button', { type: 'button', onclick: () => accountForm(account) }, 'Изменить')),
    h('ul', { class: 'ops' }, list.map(operationRow)),
    hint('«Сверить остаток» — если сумма в банке не совпадает с записями. «+» внизу записывает операцию по этому счёту.'),
  ];
}

// ---------- Долги ----------

const lenderOf = (id) => LENDERS.find((l) => l.id === id);
const lenderDot = (id) => h('span', { class: 'dot', style: `background:${lenderOf(id).color}`, title: lenderOf(id).name });
const debtById = (id) => (session.data.debts ?? []).find((d) => d.id === id);
const debtName = (d) => (d.lender === 'person' ? d.name : [d.name, lenderOf(d.lender).name].filter(Boolean).join(' · '));

function dueText(debt) {
  if (!debt.nextDate || debtLeft(debt, session.data.operations) <= 0) return null;
  const days = daysBetween(today(), debt.nextDate);
  if (days < 0) return { urgent: true, text: `Платёж просрочен: ${dateRu(debt.nextDate)}` };
  return { urgent: days <= 7, text: `${days <= 7 ? 'Скоро платёж' : 'Платёж'}: ${dateRu(debt.nextDate)}` };
}

function debtForm(debt) {
  const preview = h('span', {}, lenderDot(debt?.lender ?? 'halyk'));
  const lender = select('lender', LENDERS.map((l) => [l.id, l.name]), debt?.lender ?? 'halyk');
  const direction = select('direction', [['owe', 'Я должен'], ['owed', 'Мне должны']], debt?.direction ?? 'owe');
  const name = h('input', { name: 'name', value: debt?.name ?? '', maxlength: 40 });
  const nameLabel = h('span', {});
  const sync = () => {
    preview.replaceChildren(lenderDot(lender.value));
    nameLabel.textContent = lender.value === 'person' ? 'Имя человека' : 'Что это (ипотека, кредит, рассрочка)';
  };
  lender.addEventListener('change', sync);
  sync();
  const used = debt && session.data.operations.some((o) => o.debtId === debt.id);

  const box = dialog(debt ? 'Долг' : 'Новый долг', h('div', {},
    form([
      field('Кто', direction),
      field('Банк или человек', h('span', { class: 'with-dot' }, preview, lender)),
      h('label', { class: 'field' }, nameLabel, name),
      field('Валюта', select('currency', Object.keys(CURRENCIES).map((c) => [c, `${c} ${CURRENCIES[c]}`]), debt?.currency ?? 'KZT')),
      field(used ? 'Сумма долга до записанных платежей' : 'Сколько осталось выплатить', h('input', { name: 'amount', inputmode: 'decimal', value: amountText(debt?.amount) })),
      field('Платёж в месяц (можно не писать)', h('input', { name: 'monthly', inputmode: 'decimal', value: amountText(debt?.monthly) })),
      field('Дата следующего платежа (можно не писать)', h('input', { type: 'date', name: 'nextDate', value: debt?.nextDate ?? '' })),
    ], 'Сохранить', async (f) => {
      const title = noCardNumber(f.get('name').trim());
      if (f.get('lender') === 'person' && !title) throw new Error('Напишите имя человека.');
      if (used && (f.get('currency') !== debt.currency || f.get('direction') !== debt.direction)) {
        throw new Error('По долгу уже есть платежи: валюту и «кто должен» менять нельзя.');
      }
      const nextDate = f.get('nextDate');
      const next = {
        id: debt?.id ?? crypto.randomUUID(), direction: f.get('direction'), lender: f.get('lender'), name: title,
        currency: f.get('currency'), amount: readAmount(f.get('amount')), since: debt?.since ?? today(),
        monthly: f.get('monthly').trim() ? readAmount(f.get('monthly')) : null,
        nextDate, day: nextDate ? (nextDate === debt?.nextDate ? debt.day : Number(nextDate.slice(8))) : null,
      };
      const list = session.data.debts ?? [];
      const debts = debt ? list.map((d) => (d.id === debt.id ? next : d)) : [...list, next];
      await save({ ...session.data, schema: SCHEMA, debts });
      box.dismiss();
      render();
    }),
    debt && h('button', {
      type: 'button', class: 'danger wide',
      onclick: () => {
        if (used) return notice('Долг не удалён', 'По нему есть платежи. Сначала удалите их.');
        confirmBox('Удалить долг?', `${debtName(debt)} исчезнет из списка.`, 'Удалить', async () => {
          try {
            await save({ ...session.data, debts: session.data.debts.filter((d) => d.id !== debt.id) });
            box.dismiss();
            go({ name: 'debts' });
          } catch (e) { notice('Не удалено', e.message); }
        });
      },
    }, 'Удалить долг'),
  ), [{ text: 'Отмена' }]);
}

function paymentForm(debt) {
  const accounts = session.data.accounts.filter((a) => a.currency === debt.currency);
  if (!accounts.length) return notice('Нет подходящего счёта', `Сначала добавьте счёт в валюте ${debt.currency}.`);
  const owe = debt.direction === 'owe';
  const left = debtLeft(debt, session.data.operations);
  const account = select('accountId', accounts.map((a) => [a.id, accountName(a)]), accounts[0].id);
  const box = dialog(owe ? 'Платёж по долгу' : 'Мне вернули', h('div', {},
    form([
      field('Сумма', h('input', { name: 'amount', inputmode: 'decimal', value: amountText(Math.min(debt.monthly ?? left, left)) })),
      field(owe ? 'С какого счёта' : 'На какой счёт', account),
      field('Дата', h('input', { type: 'date', name: 'date', value: today(), required: true })),
    ], 'Записать', async (f) => {
      const amount = readAmount(f.get('amount'));
      if (amount > left) throw new Error(`Это больше остатка долга (${formatMoney(left, debt.currency)}).`);
      if (!f.get('date')) throw new Error('Укажите дату.');
      const op = { id: crypto.randomUUID(), kind: owe ? 'repay' : 'collect', debtId: debt.id, accountId: account.value, amount, date: f.get('date'), prevDue: debt.nextDate };
      const debts = session.data.debts.map((d) => (d.id === debt.id && d.nextDate
        ? { ...d, nextDate: nextMonth(d.nextDate, d.day) } : d));
      await save({ ...session.data, schema: SCHEMA, debts, operations: [...session.data.operations, op] });
      box.dismiss();
      render();
    })), [{ text: 'Отмена' }]);
}

function debtRow(d) {
  const left = debtLeft(d, session.data.operations);
  const due = dueText(d);
  return h('li', {}, h('button', { type: 'button', class: 'row', onclick: () => go({ name: 'debt', debt: d.id }) },
    lenderDot(d.lender),
    h('span', { class: 'grow' }, h('b', {}, debtName(d)), due && h('small', { class: due.urgent ? 'late' : '' }, due.text)),
    h('strong', {}, money(Math.max(left, 0), d.currency))));
}

function debtsScreen() {
  const { debts = [], operations } = session.data;
  const open = debts.filter((d) => debtLeft(d, operations) > 0);
  const closed = debts.filter((d) => debtLeft(d, operations) <= 0);
  const group = (title, direction) => {
    const list = open.filter((d) => d.direction === direction);
    return list.length > 0 && [h('h2', {}, title), h('ul', { class: 'list' }, list.map(debtRow))];
  };
  const owed = debtTotals(debts, operations, 'owed');
  return [
    header('Долги', { name: 'home' }),
    h('section', { class: 'balance' }, h('span', {}, 'Я должен всего'),
      h('strong', {}, sumText(debtTotals(debts, operations, 'owe'))),
      Object.keys(owed).length > 0 && h('small', {}, `Мне должны: ${sumText(owed)}`)),
    open.length === 0 && h('p', { class: 'empty' }, 'Открытых долгов нет.'),
    group('Я должен', 'owe'),
    group('Мне должны', 'owed'),
    closed.length > 0 && [h('h2', {}, 'Закрытые'), h('ul', { class: 'list' }, closed.map(debtRow))],
    h('button', { type: 'button', class: 'primary wide', onclick: () => debtForm() }, '+ Добавить долг или человека'),
    hint('Добавьте кредит, ипотеку, рассрочку или человека. Нажмите на строку, чтобы записать платёж.'),
  ];
}

function debtScreen() {
  const debt = debtById(view.debt);
  const left = debtLeft(debt, session.data.operations);
  const due = dueText(debt);
  const list = newestFirst(session.data.operations.filter((o) => o.debtId === debt.id));
  return [
    header(debtName(debt), { name: 'debts' }),
    h('section', { class: 'balance' },
      h('span', { class: 'with-dot' }, lenderDot(debt.lender), debt.direction === 'owe' ? 'Осталось выплатить' : 'Осталось получить'),
      h('strong', {}, money(Math.max(left, 0), debt.currency)),
      debt.monthly && h('small', {}, `Платёж в месяц: ${money(debt.monthly, debt.currency)}`),
      due && h('p', { class: due.urgent ? 'late' : 'backup-date' }, due.text)),
    h('div', { class: 'buttons' },
      left > 0 && h('button', { type: 'button', class: 'primary', onclick: () => paymentForm(debt) }, debt.direction === 'owe' ? 'Записать платёж' : 'Мне вернули'),
      h('button', { type: 'button', onclick: () => debtForm(debt) }, 'Изменить')),
    h('ul', { class: 'ops' }, list.map(operationRow)),
    hint('Платёж уменьшает долг и остаток на счёте. В расходы по разделам он не попадает. Проценты и комиссии, если хотите видеть их в расходах, записывайте отдельно.'),
  ];
}

// ---------- Выписки банков ----------

function addMenu() {
  if (!session) return;
  const box = dialog('Добавить', h('div', {},
    h('button', { type: 'button', class: 'primary wide', onclick: () => { box.dismiss(); operationForm(); } }, 'Вручную'),
    h('button', { type: 'button', class: 'wide', onclick: () => { box.dismiss(); statementMenu(); } }, 'Выписка банка (PDF)'),
  ), [{ text: 'Отмена' }]);
}

async function readPdf(file) {
  const lib = await import('./pdf.min.mjs');
  lib.GlobalWorkerOptions.workerSrc = './pdf.worker.min.mjs';
  const task = lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const doc = await task.promise;
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const { items } = await (await doc.getPage(n)).getTextContent();
      pages.push(items.filter((i) => i.str.trim()).map((i) => ({ x: i.transform[4], y: i.transform[5], s: i.str })));
    }
    return pages;
  } finally { await task.destroy(); }
}

function updateMenu() {
  const input = h('input', {
    type: 'file', accept: '.txt,text/plain', class: 'file',
    onchange: async () => {
      const file = input.files[0];
      if (!file) return;
      try {
        const parsed = parseNotifications(await file.text());
        box.dismiss();
        previewNotifications(parsed);
      } catch {
        box.dismiss();
        notice('Не получилось прочитать', 'Файл не открылся. Ничего не добавлено.');
      }
    },
  });
  const box = dialog('Обновить', h('div', {},
    h('p', {}, 'Выберите файл Banks.txt: «Файлы» → папка Shortcuts. Возьму только новые строки.'),
    h('label', { class: 'button primary wide' }, 'Выбрать Banks.txt', input),
    h('button', { type: 'button', class: 'wide', onclick: async () => {
      let text = '';
      try { text = await navigator.clipboard.readText(); } catch { /* не разрешили вставку */ }
      box.dismiss();
      if (!text.trim()) return notice('Буфер пуст', 'Скопируйте весь текст из Banks.txt и нажмите «Вставить из буфера» ещё раз. Если телефон спросит, нажмите «Вставить».');
      previewNotifications(parseNotifications(text));
    } }, 'Вставить из буфера'),
  ), [{ text: 'Отмена' }]);
}

function previewNotifications({ found, unknown }) {
  if (!found.length && !unknown.length) return notice('Не тот файл', 'Не нашлось ни одной строки с датой и временем. Выберите Banks.txt.');
  const plan = planNotifications(session.data, found);
  const unclear = unknown.length > 0 && h('div', {},
    h('p', { class: 'warn' }, `Непонятных уведомлений: ${unknown.length}. Они не добавлены. Пришлите пример, и программа научится.`),
    h('ul', {}, unknown.slice(-3).map((u) => h('li', {}, h('small', {}, `${dateRu(u.date)}: ${u.body.slice(0, 80)}`)))));
  if (!plan.fresh) {
    return dialog('Нового нет', h('div', {}, h('p', {}, 'Понятные строки из файла уже записаны.'), unclear), [{ text: 'Понятно' }]);
  }
  const account = (id) => plan.accounts.find((a) => a.id === id);
  const names = { transfer: 'между своими счетами', income: 'поступление' };
  const skip = new Set(plan.added.filter((o) => o.maybe));
  const rows = plan.added.map((o) => h('li', {}, h('div', { class: 'preview-line' },
    h('span', { class: 'grow' },
      h('b', {}, o.kind === 'transfer' ? `${bankOf(account(o.accountId).bank).name} → ${bankOf(account(o.toAccountId).bank).name}` : o.title),
      h('small', {}, [dateRu(o.date), o.time, names[o.kind] ?? o.category].filter(Boolean).join(' · '))),
    h('strong', { class: o.kind === 'income' ? 'plus' : '' }, (o.kind === 'income' ? '+' : o.kind === 'expense' ? '−' : '') + formatMoney(o.amount, 'KZT'))),
    o.maybe && maybeBox(o, skip)));
  const box = dialog('Новые траты и переводы', h('div', {},
    h('p', {}, `Новых: ${plan.added.length - skip.size}. Уже были записаны: ${plan.skipped}.${skip.size ? ` Похожих на записанные: ${skip.size}, посмотрите их ниже.` : ''}`),
    plan.created.length > 0 && h('p', { class: 'warn' }, `Будет создан счёт: ${plan.created.map((id) => bankOf(id).name).join(', ')}. Потом нажмите на нём «Сверить остаток».`),
    h('ul', { class: 'preview' }, rows),
    unclear,
    form([], 'Добавить', async () => {
      const operations = plan.operations.filter((o) => !skip.has(o)).map(({ maybe, ...o }) => o);
      await save({ ...session.data, schema: SCHEMA, accounts: plan.accounts, operations, seen: plan.seen });
      box.dismiss();
      render();
      notice('Добавлено', `Операций: ${plan.added.length - skip.size}.`);
    }),
  ), [{ text: 'Отмена' }]);
}

function statementMenu() {
  const slot = (bank) => {
    const input = h('input', {
      type: 'file', accept: '.pdf,application/pdf', class: 'file',
      onchange: async () => {
        const file = input.files[0];
        input.value = '';
        if (!file) return;
        const wait = dialog('Читаю выписку…', h('p', {}, 'Это может занять несколько секунд.'), []);
        try {
          const statement = parseStatement(await readPdf(file));
          wait.dismiss();
          box.dismiss();
          if (statement.bank === bank.id) previewImport(statement);
          else confirmBox('Это другой банк', `Вы выбрали место «${bank.name}», а это выписка ${bankOf(statement.bank).name}. Разобрать как ${bankOf(statement.bank).name}?`, 'Да, разобрать', () => previewImport(statement));
        } catch (e) {
          wait.dismiss();
          const known = /^(Не узнаю|В выписке|Не получилось)/.test(e.message);
          notice('Не получилось прочитать', known ? e.message : 'Это не похоже на PDF-выписку, или файл повреждён.');
        }
      },
    });
    return h('label', { class: 'button slot' }, dot(bank.id), bank.name, input);
  };
  const box = dialog('Выписка банка', h('div', {},
    h('p', {}, 'Выберите банк и PDF-файл. Выписка читается только в телефоне.'),
    BANKS.filter((b) => !['cash', 'alatau'].includes(b.id)).map(slot),
    h('p', { class: 'empty' }, 'Alatau City: пока не читаю, нужен пример выписки.'),
  ), [{ text: 'Отмена' }]);
}

// Похоже на уже записанное с разницей в день-два: решает пользователь, по умолчанию не добавляем.
function maybeBox(o, skip) {
  const input = h('input', { type: 'checkbox' });
  input.addEventListener('change', () => { if (input.checked) skip.delete(o); else skip.add(o); });
  return h('label', { class: 'maybe' }, input, h('span', {}, `Похоже на запись от ${dateRu(o.maybe)}. Отметьте, если это другая операция и её надо добавить.`));
}

// Список найденного на проверку. Пока не нажата «Добавить», ничего не меняется.
function previewImport(statement) {
  const plan = planImport(session.data, statement);
  const { account, added } = plan;
  const bank = bankOf(statement.bank);
  const loaded = () => ({ ...session.data.statements, [statement.bank]: today() });
  if (!added.length) {
    // Нового нет, но выписка проверена: напоминать об этом банке неделю не нужно.
    save({ ...session.data, operations: plan.operations, statements: loaded() }).then(render).catch((e) => notice('Не сохранено', e.message));
    return notice('Всё уже записано', `В выписке ${bank.name} нет ничего нового.`);
  }

  const debts = (session.data.debts ?? []).filter((d) => d.direction === 'owe' && d.currency === account.currency);
  const mortgage = debts.find((d) => d.lender === 'otbasy');
  const picks = new Map(); // операция → выбранный раздел или долг
  const touched = new Set();
  for (const o of added) {
    if (o.kind !== 'expense') continue;
    picks.set(o, mortgage && /ЖилстройСбер|Отбасы/i.test(o.title) ? `debt:${mortgage.id}` : o.category);
  }

  const skip = new Set(added.filter((o) => o.maybe));
  const selects = new Map();
  const options = [...categoriesOf(session.data).map((c) => [c, c]), ...debts.map((d) => [`debt:${d.id}`, `Платёж по долгу: ${debtName(d)}`])];
  const names = { transfer: 'между своими счетами', income: 'поступление' };
  const rows = [...added].sort((a, b) => b.date.localeCompare(a.date)).map((o) => {
    let choice = null;
    if (o.kind === 'expense') {
      choice = select(`c${selects.size}`, options, picks.get(o));
      selects.set(o, choice);
      // Один выбор действует на все такие же названия.
      choice.addEventListener('change', () => {
        for (const [other, el] of selects) {
          if (other.title !== o.title) continue;
          el.value = choice.value;
          picks.set(other, choice.value);
          touched.add(other);
        }
      });
    }
    const title = o.kind === 'transfer' ? 'Перевод' : o.title;
    const sign = o.kind === 'income' ? '+' : o.kind === 'expense' ? '−' : '';
    return h('li', {},
      h('div', { class: 'preview-line' },
        h('span', { class: 'grow' }, h('b', {}, title), h('small', {}, [dateRu(o.date), names[o.kind], originalText(o)].filter(Boolean).join(' · '))),
        h('strong', { class: o.kind === 'income' ? 'plus' : '' }, sign + formatMoney(o.amount, account.currency))),
      choice,
      o.maybe && maybeBox(o, skip));
  });

  // Остаток на конец выписки: что говорит банк и что получится в записях.
  const after = balance(account, [...plan.operations, ...added.filter((o) => !skip.has(o))].filter((o) => o.date <= plan.last));
  const match = statement.closing === null ? null
    : after === statement.closing ? `Остаток сходится с выпиской: ${formatMoney(after, account.currency)}.`
      : `По выписке остаток ${formatMoney(statement.closing, account.currency)}, а в записях получится ${formatMoney(after, account.currency)}. После добавления нажмите на счёте «Сверить остаток».`;

  const box = dialog(`Выписка ${bank.name}`, h('div', {},
    h('p', { class: 'with-dot' }, dot(bank.id), `${dateRu(plan.first)} — ${dateRu(plan.last)}`),
    h('p', {}, `Новых операций: ${added.length - skip.size}. Похожих на записанные: ${skip.size}. Уже были записаны: ${plan.skipped}.${plan.isNew ? ` Счёт ${bank.name} будет создан.` : ''}`),
    statement.foreign > 0 && h('div', {},
      h('p', { class: 'warn' }, `Операции не в тенге (${statement.foreign}) пока не добавляю. Если нужны, запишите их вручную:`),
      h('ul', {}, statement.foreignRows.map((r) => h('li', {}, `${dateRu(r.date)}: ${r.amount === null ? '?' : formatMoney(r.amount, 'KZT').replace('₸', r.currency)} ${r.title}`)))),
    match && h('p', { class: after === statement.closing ? '' : 'warn' }, match),
    h('ul', { class: 'preview' }, rows),
    form([], 'Добавить', async () => {
      let { rules = {} } = session.data;
      const ready = added.filter((o) => !skip.has(o)).map((source) => {
        const { maybe, ...o } = source;
        const pick = picks.get(source);
        if (!pick) return o;
        if (pick.startsWith('debt:')) {
          const { category, title, ...rest } = o;
          return { ...rest, kind: 'repay', debtId: pick.slice(5) };
        }
        if (touched.has(source)) rules = learn(rules, o.title, pick);
        return { ...o, category: pick };
      });
      const accounts = plan.isNew ? [...session.data.accounts, account]
        : session.data.accounts.map((a) => (a.id === account.id ? account : a));
      await save({ ...session.data, schema: SCHEMA, accounts, operations: [...plan.operations, ...ready], rules, statements: loaded() });
      box.dismiss();
      render();
      notice('Добавлено', `Операций: ${ready.length}.`);
    }),
  ), [{ text: 'Отмена' }]);
}

// ---------- Лимиты и советы ----------

const LEVEL_TITLE = { ok: 'Всё в порядке', warn: 'Близко к лимиту', over: 'Много тратите' };

function limitBar(spent, limit) {
  const { ratio, left, level } = limitState(spent, limit);
  return h('span', { class: 'limit' },
    h('span', { class: `bar ${level}` }, h('i', { style: `width:${Math.min(ratio, 1) * 100}%` })),
    h('small', { class: level === 'over' ? 'late' : '' },
      `${left >= 0 ? 'осталось' : 'перебор на'} ${money(Math.abs(left), 'KZT')} из ${money(limit, 'KZT')}`));
}

function toggleAdvice(month) {
  go({ name: 'home', month, advice: !view.advice });
}

// Смайлик рядом с «У меня есть»: по нажатию — состояние и советы.
const FACE = { ok: '😊', warn: '😐', over: '😟' };
function statusFace(month, level) {
  return h('button', {
    type: 'button', class: 'face', 'aria-expanded': String(Boolean(view.advice)),
    'aria-label': `Состояние: ${LEVEL_TITLE[level]}. Советы`, onclick: () => toggleAdvice(month),
  }, FACE[level]);
}

function statusPanel(month, level, items) {
  const limits = Object.entries(session.data.limits ?? {});
  const spent = spending(session.data, month);
  const inKzt = (name) => spent[name]?.KZT ?? 0;
  const allSpent = Object.values(spent).reduce((sum, v) => sum + (v.KZT ?? 0), 0);
  const allLimit = limits.reduce((sum, [, v]) => sum + v, 0);
  const tone = select('tone', Object.entries(TONES), session.data.tone ?? 'soft');
  tone.addEventListener('change', async () => {
    try { await save({ ...session.data, tone: tone.value }); render(); }
    catch (e) { notice('Не сохранено', e.message); }
  });
  return h('section', { class: `status ${level}` },
    h('h2', {}, LEVEL_TITLE[level]),
    h('p', {}, `Потрачено за ${monthName(month)}: ${money(allSpent, 'KZT')}`),
    limits.length > 0 && [
      h('b', {}, 'Все лимиты вместе'),
      limitBar(limits.reduce((sum, [name]) => sum + inKzt(name), 0), allLimit),
      h('ul', { class: 'status-limits' }, limits.map(([name, limit]) => h('li', {}, h('b', {}, name), limitBar(inKzt(name), limit)))),
    ],
    h('ul', { class: 'tips' }, items.map((text) => h('li', {}, text))),
    field('Тон советов', tone),
    h('button', { type: 'button', class: 'wide', onclick: () => toggleAdvice(month) }, 'Свернуть'));
}

function limitsScreen() {
  const data = session.data;
  const limits = data.limits ?? {};
  const spent = spending(data, today().slice(0, 7));
  const inputs = new Map();
  const rows = categoriesOf(data).map((name) => {
    const saved = limits[name];
    const number = h('input', { inputmode: 'decimal', value: amountText(saved), placeholder: 'нет', 'aria-label': `Лимит: ${name}` });
    const range = h('input', { type: 'range', min: 0, max: Math.max(500_000, (saved ?? 0) / 100), step: 1000, value: (saved ?? 0) / 100, 'aria-label': `Ползунок: ${name}` });
    range.addEventListener('input', () => { number.value = Number(range.value) ? amountText(Number(range.value) * 100) : ''; });
    number.addEventListener('input', () => { range.value = (parseMoney(number.value) ?? 0) / 100; });
    inputs.set(name, number);
    const used = spent[name]?.KZT ?? 0;
    const own = (data.custom ?? []).includes(name);
    return h('li', { class: 'limit-row' },
      h('div', { class: 'limit-head' }, h('b', {}, name), number),
      range,
      saved ? limitBar(used, saved) : h('small', {}, `В этом месяце: ${money(used, 'KZT')}`),
      own && h('button', { type: 'button', class: 'danger', onclick: () => removeCategory(name) }, 'Удалить свой раздел'));
  });
  const fresh = h('input', { name: 'fresh', maxlength: 20, placeholder: 'Например: Машина' });
  return [
    header('Лимиты', { name: 'home' }),
    h('p', {}, 'Лимит на месяц в тенге. Двигайте ползунок или впишите число. Пусто — без лимита.'),
    h('ul', { class: 'limits' }, rows),
    form([], 'Сохранить лимиты', async () => {
      const next = {};
      for (const [name, input] of inputs) {
        const text = input.value.trim();
        if (text && text !== '0') next[name] = readAmount(text);
      }
      await save({ ...session.data, limits: next });
      go({ name: 'home' });
    }),
    h('h2', {}, 'Свой раздел'),
    form(field('Название', fresh), 'Добавить раздел', async () => {
      const name = noCardNumber(fresh.value.trim());
      if (!name) throw new Error('Напишите название.');
      if (name.startsWith('debt:') || categoriesOf(session.data).some((c) => c.toLowerCase() === name.toLowerCase())) throw new Error('Такой раздел уже есть.');
      await save({ ...session.data, custom: [...(session.data.custom ?? []), name] });
      render();
    }),
    hint('Задайте лимит, и на главном экране появится полоска: сколько ещё можно потратить.'),
  ];
}

function removeCategory(name) {
  if (session.data.operations.some((o) => o.category === name)) {
    return notice('Раздел не удалён', 'В нём есть траты. Сначала перенесите их в другой раздел.');
  }
  confirmBox('Удалить раздел?', `«${name}» и его лимит исчезнут.`, 'Удалить', async () => {
    try {
      const { [name]: _, ...limits } = session.data.limits ?? {};
      const rules = Object.fromEntries(Object.entries(session.data.rules ?? {}).filter(([, c]) => c !== name));
      await save({ ...session.data, limits, rules, custom: session.data.custom.filter((c) => c !== name) });
      render();
    } catch (e) { notice('Не удалено', e.message); }
  });
}

// ---------- Инвестиции ----------
// Суммы вписываются вручную: сколько вложено и сколько стоит сейчас. В «У меня есть» не входят.

const signed = (value, currency) => (value > 0 && !hidden ? '+' : '') + money(value, currency);

function investScreen() {
  const brokers = session.data.brokers ?? [];
  const totalsBy = {};
  for (const b of brokers) {
    const t = (totalsBy[b.currency] ??= { value: 0, result: 0 });
    t.value += b.value;
    t.result += brokerResult(b);
  }
  return [
    header('Инвестиции'),
    Object.entries(totalsBy).map(([currency, t]) => h('div', { class: 'card invest-total' },
      h('span', {}, 'Сейчас стоит'),
      h('strong', {}, money(t.value, currency)),
      h('small', { class: t.result < 0 ? 'late' : 'plus' }, `Результат: ${signed(t.result, currency)}`))),
    brokers.length === 0 && h('p', { class: 'empty' }, 'Брокеров пока нет.'),
    h('ul', { class: 'list' }, brokers.map((b) => h('li', {}, h('button', { type: 'button', class: 'row', onclick: () => brokerForm(b) },
      h('span', { class: 'grow' }, h('b', {}, b.name), h('small', {}, `Вложено ${money(b.invested, b.currency)} · обновлено ${dateRu(b.updated)}`)),
      h('strong', {}, money(b.value, b.currency), h('small', { class: brokerResult(b) < 0 ? 'late' : 'plus' }, signed(brokerResult(b), b.currency))))))),
    h('button', { type: 'button', class: 'primary wide', onclick: () => brokerForm() }, 'Добавить брокера'),
    hint('Добавьте брокера и время от времени вписывайте, сколько стоят ваши бумаги. Эти деньги не входят в «У меня есть».'),
  ];
}

function brokerForm(broker) {
  const name = h('input', { name: 'name', value: broker?.name ?? '', maxlength: 30, list: 'brokers', placeholder: 'Например: Freedom Broker' });
  const currency = select('currency', [['KZT', 'Тенге'], ['USD', 'Доллары']], broker?.currency ?? 'USD');
  const amount = (key, label) => field(label, h('input', { name: key, inputmode: 'decimal', value: amountText(broker?.[key]), placeholder: '0' }));
  const box = dialog(broker ? broker.name : 'Новый брокер', h('div', {},
    form([
      field('Название', name),
      h('datalist', { id: 'brokers' }, ['Halyk Finance', 'Freedom Broker', 'Alatau City Invest'].map((v) => h('option', { value: v }))),
      field('Валюта', currency),
      amount('invested', 'Всего вложено'),
      amount('value', 'Сейчас стоит'),
      amount('dividends', 'Получено дивидендов'),
      amount('fees', 'Комиссии'),
    ], 'Сохранить', async (f) => {
      const title = noCardNumber(name.value.trim());
      if (!title) throw new Error('Напишите название брокера.');
      const read = (key) => (String(f.get(key)).trim() ? readAmount(f.get(key)) : 0);
      const next = { id: broker?.id ?? crypto.randomUUID(), name: title, currency: currency.value, invested: read('invested'), value: read('value'), dividends: read('dividends'), fees: read('fees'), updated: today() };
      const list = session.data.brokers ?? [];
      await save({ ...session.data, brokers: broker ? list.map((b) => (b.id === broker.id ? next : b)) : [...list, next] });
      box.dismiss();
      render();
    }),
    broker && h('button', { type: 'button', class: 'danger wide', onclick: () => {
      box.dismiss();
      confirmBox('Удалить брокера?', `«${broker.name}» и его суммы исчезнут.`, 'Удалить', async () => {
        try {
          await save({ ...session.data, brokers: session.data.brokers.filter((b) => b.id !== broker.id) });
          render();
        } catch (e) { notice('Не удалено', e.message); }
      });
    } }, 'Удалить'),
  ), [{ text: 'Отмена' }]);
}

// ---------- Платежи ----------

function paymentsScreen() {
  const data = session.data;
  const list = paymentList(data, today());
  const debts = (data.debts ?? []).filter((d) => d.direction === 'owe' && d.nextDate && debtLeft(d, data.operations) > 0);
  const rows = [
    ...list.map((p) => ({ date: p.nextDate, days: p.days, title: p.title, amount: p.amount && money(p.amount, 'KZT'), note: p.auto ? 'найдено по тратам' : p.every === 'year' ? 'раз в год' : 'каждый месяц', open: () => plannedForm(p) })),
    ...debts.map((d) => ({ date: d.nextDate, days: daysBetween(today(), d.nextDate), title: debtName(d), amount: d.payment && money(d.payment, d.currency), note: 'долг', open: () => go({ name: 'debts' }) })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  return [
    header('Платежи'),
    rows.length === 0 && h('p', { class: 'empty' }, 'Пока пусто. Загрузите выписку, и повторяющиеся платежи найдутся сами.'),
    h('ul', { class: 'list' }, rows.map((r) => h('li', {}, h('button', { type: 'button', class: 'row', onclick: r.open },
      h('span', { class: 'grow' }, h('b', {}, r.title), h('small', {}, `${dateRu(r.date)} · ${r.note}`),
        h('small', { class: r.days <= 7 ? 'late' : '' }, dueLabel(r.days))),
      h('strong', {}, r.amount || '—'))))),
    h('button', { type: 'button', class: 'primary wide', onclick: () => plannedForm() }, 'Добавить платёж'),
    hint('Интернет, связь, подписки. Напоминание видно, когда вы открываете приложение.'),
  ];
}

// Напоминание на главной: то, что платить в ближайшие 5 дней или уже пора.
function dueCard() {
  const soon = paymentList(session.data, today()).filter((p) => p.days <= 5);
  return soon.length > 0 && h('button', { type: 'button', class: 'remind', onclick: () => go({ name: 'payments' }) },
    h('b', {}, `Платёж: ${soon[0].title}`),
    h('small', {}, `${dueLabel(soon[0].days)}${soon.length > 1 ? ` · и ещё ${soon.length - 1}` : ''}`));
}

function plannedForm(payment) {
  const title = h('input', { name: 'title', value: payment?.title ?? '', maxlength: 60, placeholder: 'Например: Транстелеком' });
  const every = select('every', [['month', 'Каждый месяц'], ['year', 'Раз в год']], payment?.every ?? 'month');
  const own = payment && !payment.auto;
  const rest = () => (session.data.payments ?? []).filter((p) => p.id !== payment?.id);
  const box = dialog(payment ? payment.title : 'Новый платёж', h('div', {},
    form([
      field('За что (как в банке — тогда оплата отметится сама)', title),
      field('Сумма, ₸ (можно не писать)', h('input', { name: 'amount', inputmode: 'decimal', value: amountText(payment?.amount) })),
      field('Следующая дата', h('input', { type: 'date', name: 'nextDate', value: payment?.nextDate ?? today(), required: true })),
      field('Как часто', every),
    ], 'Сохранить', async (f) => {
      const name = noCardNumber(title.value.trim());
      if (!name) throw new Error('Напишите, за что платёж.');
      if (!f.get('nextDate')) throw new Error('Укажите дату.');
      const next = { id: own ? payment.id : crypto.randomUUID(), title: name, every: every.value, nextDate: f.get('nextDate') };
      if (String(f.get('amount')).trim()) next.amount = readAmount(f.get('amount'));
      // Переименованный найденный платёж не должен всплыть второй раз под старым названием.
      const ignored = payment?.auto ? [...(session.data.ignored ?? []), payment.key] : session.data.ignored;
      await save({ ...session.data, payments: [...rest(), next], ignored });
      box.dismiss();
      render();
    }),
    payment && h('button', { type: 'button', class: 'danger wide', onclick: async () => {
      try {
        const data = own ? { ...session.data, payments: rest(), ignored: [...(session.data.ignored ?? []), payment.title.trim().toLowerCase()] }
          : { ...session.data, ignored: [...(session.data.ignored ?? []), payment.key] };
        await save(data);
        box.dismiss();
        render();
      } catch (e) { notice('Не сохранено', e.message); }
    } }, 'Больше не напоминать'),
  ), [{ text: 'Отмена' }]);
}

// ---------- Цели ----------

function goalsScreen() {
  const goals = session.data.goals ?? [];
  return [
    header('Цели'),
    goals.length === 0 && h('p', { class: 'empty' }, 'Целей пока нет.'),
    h('ul', { class: 'list' }, goals.map((g) => {
      const left = Math.max(g.target - g.saved, 0);
      const months = g.deadline ? Math.max(Math.ceil(daysBetween(today(), g.deadline) / 30), 1) : 0;
      return h('li', {}, h('button', { type: 'button', class: 'row', onclick: () => goalForm(g) },
        h('span', { class: 'grow' }, h('b', {}, g.title),
          h('span', { class: 'bar ok' }, h('i', { style: `width:${Math.min(g.saved / g.target, 1) * 100}%` })),
          h('small', {}, left ? `осталось ${money(left, g.currency)} из ${money(g.target, g.currency)}` : 'Цель достигнута!'),
          left > 0 && months > 0 && h('small', {}, `по ${money(Math.ceil(left / months / 100) * 100, g.currency)} в месяц до ${dateRu(g.deadline)}`)),
        h('strong', {}, money(g.saved, g.currency))));
    })),
    h('button', { type: 'button', class: 'primary wide', onclick: () => goalForm() }, 'Добавить цель'),
    hint('Нажмите на цель, чтобы вписать, сколько отложили. Счета от этого не меняются.'),
  ];
}

function goalForm(goal) {
  const title = h('input', { name: 'title', value: goal?.title ?? '', maxlength: 40, placeholder: 'Например: отпуск' });
  const currency = select('currency', [['KZT', 'Тенге'], ['USD', 'Доллары']], goal?.currency ?? 'KZT');
  const money_ = (key, label) => field(label, h('input', { name: key, inputmode: 'decimal', value: amountText(goal?.[key]), placeholder: '0' }));
  const rest = () => (session.data.goals ?? []).filter((g) => g.id !== goal?.id);
  const box = dialog(goal ? goal.title : 'Новая цель', h('div', {},
    form([
      field('На что копите', title),
      field('Валюта', currency),
      money_('target', 'Сколько нужно'),
      money_('saved', 'Сколько уже отложено'),
      field('К какой дате (можно не писать)', h('input', { type: 'date', name: 'deadline', value: goal?.deadline ?? '' })),
    ], 'Сохранить', async (f) => {
      const name = noCardNumber(title.value.trim());
      if (!name) throw new Error('Напишите, на что копите.');
      const target = readAmount(f.get('target'));
      const saved = String(f.get('saved')).trim() ? readAmount(f.get('saved')) : 0;
      const next = { id: goal?.id ?? crypto.randomUUID(), title: name, currency: currency.value, target, saved, deadline: f.get('deadline') || undefined };
      const list = session.data.goals ?? [];
      await save({ ...session.data, goals: goal ? list.map((g) => (g.id === goal.id ? next : g)) : [...list, next] });
      box.dismiss();
      render();
    }),
    goal && h('button', { type: 'button', class: 'danger wide', onclick: () => {
      box.dismiss();
      confirmBox('Удалить цель?', `«${goal.title}» исчезнет.`, 'Удалить', async () => {
        try { await save({ ...session.data, goals: rest() }); render(); }
        catch (e) { notice('Не удалено', e.message); }
      });
    } }, 'Удалить'),
  ), [{ text: 'Отмена' }]);
}

// ---------- Отчёт ----------

function reportScreen() {
  const month = view.month ?? today().slice(0, 7);
  const r = monthReport(session.data, month);
  const kzt = (v) => money(v, 'KZT');
  const change = (v) => (v === 0 ? 'как в прошлом' : `${v > 0 ? 'больше' : 'меньше'} на ${kzt(Math.abs(v))}`);
  return [
    header('Отчёт', { name: 'home', month }),
    h('div', { class: 'month' },
      roundButton('back', 'Предыдущий месяц', () => go({ name: 'report', month: shiftMonth(month, -1) })),
      h('h2', {}, monthName(month)),
      roundButton('next', 'Следующий месяц', () => go({ name: 'report', month: shiftMonth(month, 1) }))),
    h('div', { class: 'card invest-total' },
      h('span', {}, 'Потрачено'), h('strong', {}, kzt(r.spent)),
      h('small', {}, `В прошлом месяце: ${kzt(r.before)}. Сейчас ${change(r.spent - r.before)}.`),
      h('small', {}, `Получено: ${kzt(r.income)}`)),
    h('h2', {}, 'Куда ушло'),
    h('ul', { class: 'list' }, r.categories.map((c) => h('li', {}, h('button', { type: 'button', class: 'row', onclick: () => go({ name: 'category', category: c.name, month }) },
      h('span', { class: 'grow' }, h('b', {}, c.name), h('small', { class: c.change > 0 ? 'late' : 'plus' }, change(c.change))),
      h('strong', {}, kzt(c.spent)))))),
    r.biggest.length > 0 && [h('h2', {}, 'Самые крупные траты'), h('ul', { class: 'ops' }, r.biggest.map(operationRow))],
  ];
}

// ---------- Ещё ----------

function moreScreen() {
  const item = (title, note, onclick) => h('li', {}, h('button', { type: 'button', class: 'row', onclick },
    h('span', { class: 'grow' }, h('b', {}, title), h('small', {}, note)), h('span', {}, '›')));
  return [
    header('Ещё', { name: 'home' }),
    h('ul', { class: 'list' },
      item('Обновить переводы', 'Banks.txt или буфер обмена', updateMenu),
      item('Выписка банка', 'PDF из приложения банка', statementMenu),
      item('Лимиты и разделы', 'Сколько тратить в месяц', () => go({ name: 'limits' })),
      faceSupported() && item(faceOn ? 'Выключить Face ID' : 'Включить Face ID', 'Вход без пароля', toggleFace),
      item('Отчёт за месяц', 'Куда ушли деньги', () => go({ name: 'report' })),
      item('Копии', 'Сохранить и восстановить', () => go({ name: 'copies' }))),
    hint('Здесь то, что нужно не каждый день.'),
  ];
}

// ---------- Копии ----------

function copiesScreen() {
  const KIND = { week: 'Недельная', month: 'Месячная', before: 'Перед восстановлением' };
  const list = h('ul', { class: 'list' });
  store.listSnapshots().then((items) => {
    if (!items.length) list.append(h('li', { class: 'empty' }, 'Появятся после добавления счёта и следующего входа.'));
    for (const s of items.sort((a, b) => b.at - a.at)) {
      list.append(h('li', {}, h('button', {
        type: 'button', class: 'row',
        onclick: async () => {
          try {
            // Тот же пароль — открываем сразу, иначе спрашиваем.
            if (s.envelope.salt === session.lock.salt) {
              confirmRestore(s.envelope, await openWithLock(s.envelope, session.lock), session.lock);
            } else askPassword(s.envelope);
          } catch (e) { notice('Копия не открывается', e.message); }
        },
      }, h('span', { class: 'grow' }, h('b', {}, KIND[s.kind]), h('small', {}, dateRu(s.at))), h('span', {}, 'Вернуть'))));
    }
  });
  return [
    header('Копии', { name: 'home' }),
    h('p', {}, lastBackupAt ? `Последняя копия в файл: ${dateRu(lastBackupAt)}` : 'Копия в файл ещё не сохранялась.'),
    h('button', { type: 'button', class: 'primary wide', onclick: saveCopy }, 'Сохранить копию'),
    filePicker(),
    h('h2', {}, 'Автокопии внутри приложения'),
    list,
    hint('«Сохранить копию» кладёт зашифрованный файл в телефон. Автокопии спасают от ошибок, но пропадут вместе со значком приложения.'),
  ];
}

// ---------- Общее ----------

function render() {
  const screens = { home: homeScreen, accounts: accountsScreen, account: accountScreen, category: categoryScreen, debts: debtsScreen, debt: debtScreen, limits: limitsScreen, more: moreScreen, invest: investScreen, payments: paymentsScreen, goals: goalsScreen, report: reportScreen, copies: copiesScreen };
  const tabButton = (name, iconName, text) => h('button', {
    type: 'button', 'aria-current': view.name === name && 'page', 'aria-label': text,
    onclick: () => (name === 'home' && view.name === 'home' && window.scrollY < 10 ? quickMenu() : go({ name })),
  }, icon(iconName), h('small', {}, text));
  root.replaceChildren(
    h('main', {}, screens[view.name]()),
    h('nav', {},
      tabButton('invest', 'chart', 'Инвест'),
      tabButton('home', 'home', 'Главная'),
      h('button', { type: 'button', class: 'add', 'aria-label': 'Добавить операцию', onclick: addMenu }, icon('plus')),
      tabButton('payments', 'calendar', 'Платежи'),
      tabButton('goals', 'target', 'Цели')));
}

async function start() {
  try {
    const envelope = await store.get('vault');
    root.replaceChildren(envelope ? unlockScreen(envelope, await store.get('face')) : setupScreen());
  } catch {
    root.replaceChildren(h('main', {}, h('p', {}, 'Не получилось открыть хранилище телефона. Закройте приложение и откройте снова.')));
  }
}

let hiddenAt = null;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (session && hiddenAt && Date.now() - hiddenAt > LOCK_AFTER) lockApp();
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js');
start();
