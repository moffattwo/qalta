// Экраны приложения.
import {
  BANKS, CURRENCIES, parseMoney, formatMoney, totals, emptyData,
  newKey, seal, openWithPassword, openWithLock, parseBackup, backupOverdue,
  balance, spending, guessCategory, learn, CATEGORIES, SCHEMA,
} from './core.js';
import * as store from './store.js';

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
      field('Пароль (не короче 6 знаков)', passwordInput('a', 'new-password')),
      field('Пароль ещё раз', passwordInput('b', 'new-password')),
    ], 'Создать', async (f) => {
      if (f.get('a').length < 6) throw new Error('Пароль слишком короткий.');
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

function unlockScreen(envelope) {
  return h('main', { class: 'entry' },
    h('h1', {}, 'Qalta'),
    form(field('Пароль', passwordInput('password', 'current-password')), 'Войти', async (f) => {
      const { data, lock } = await openWithPassword(envelope, f.get('password'));
      await enter(data, lock, envelope);
    }),
    hint('Введите свой пароль, чтобы открыть записи.'));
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

const header = (title, back) => h('header', {},
  back && roundButton('back', 'Назад', () => go(back)),
  h('h1', {}, title),
  roundButton(hidden ? 'eyeOff' : 'eye', hidden ? 'Показать суммы' : 'Скрыть суммы', toggleHidden),
  roundButton('lock', 'Запереть приложение', lockApp));

// Строка операции: точка банка, название, дата, сумма.
function operationRow(o) {
  const from = accountById(o.accountId);
  const to = o.kind === 'transfer' ? accountById(o.toAccountId) : null;
  const sign = o.kind === 'expense' || (o.kind === 'adjust' && o.amount < 0) ? '−' : o.kind === 'transfer' ? '' : '+';
  const title = o.kind === 'transfer' ? `${accountName(from)} → ${accountName(to)}`
    : o.kind === 'adjust' ? 'Сверка остатка' : o.title || o.category || 'Доход';
  return h('li', {}, h('button', { type: 'button', class: 'op', onclick: () => operationForm(o) },
    h('span', { class: 'dots' }, dot(from.bank), to && dot(to.bank)),
    h('span', { class: 'grow' }, h('b', {}, title), h('small', {}, `${dateRu(o.date)} · ${accountName(from)}`)),
    h('strong', { class: o.kind === 'income' ? 'plus' : '' }, sign + money(Math.abs(o.amount), from.currency))));
}

const newestFirst = (list) => [...list].reverse().sort((a, b) => b.date.localeCompare(a.date));

// ---------- Новая операция и исправление ----------

function operationForm(op) {
  const { accounts } = session.data;
  if (!accounts.length) return accountForm();
  if (op?.kind === 'adjust') {
    return confirmBox('Удалить поправку?', `Поправка при сверке от ${dateRu(op.date)}. Остаток пересчитается.`, 'Удалить', () => removeOperation(op));
  }
  const cash = accounts.find((a) => a.bank === 'cash');
  const options = accounts.map((a) => [a.id, accountName(a)]);
  const kind = select('kind', [['expense', 'Расход'], ['income', 'Доход'], ['transfer', 'Перевод или обмен']], op?.kind ?? 'expense');
  const from = select('accountId', options, op?.accountId ?? view.account ?? (cash ?? accounts[0]).id);
  const to = select('toAccountId', options, op?.toAccountId ?? accounts.find((a) => a.id !== from.value)?.id);
  const title = h('input', { name: 'title', value: op?.title ?? '', maxlength: 60, placeholder: 'Например: такси' });
  const category = select('category', [['', 'Выберите раздел'], ...CATEGORIES.map((c) => [c, c])], op?.category ?? view.category ?? '');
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
    await save({ ...session.data, operations: session.data.operations.filter((o) => o.id !== op.id) });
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

function homeScreen() {
  const { accounts, operations } = session.data;
  const sum = totals(accounts, operations);
  const month = view.month ?? today().slice(0, 7);
  const spent = Object.entries(spending(session.data, month))
    .sort(([, a], [, b]) => (b.KZT ?? 0) - (a.KZT ?? 0) || (b.USD ?? 0) - (a.USD ?? 0));
  const recent = newestFirst(operations).slice(0, 5);
  const overdue = backupOverdue(lastBackupAt, Date.now());
  return [
    header('Qalta'),
    h('button', { type: 'button', class: 'card balance', onclick: () => go({ name: 'accounts' }) },
      h('span', {}, 'У меня есть  ›'),
      (Object.keys(sum).length ? Object.entries(sum) : [['KZT', 0]]).map(([c, v]) => h('strong', {}, money(v, c)))),
    h('div', { class: 'card muted' }, h('span', {}, 'Осталось долгов'), h('b', {}, 'Появится следующим шагом')),
    h('button', {
      type: 'button', class: 'primary wide with-icon',
      onclick: () => notice('Обновить', 'Здесь будете загружать свои переводы: файл Banks.txt и выписки банков. Пока не работает: нужны примеры строк и выписок.'),
    }, icon('refresh'), 'Обновить'),
    h('p', { class: overdue ? 'backup-date late' : 'backup-date' },
      lastBackupAt ? `Последняя копия: ${dateRu(lastBackupAt)}` : 'Копия ещё не сохранялась'),
    h('div', { class: 'month' },
      roundButton('back', 'Предыдущий месяц', () => go({ name: 'home', month: shiftMonth(month, -1) })),
      h('h2', {}, `Расходы: ${monthName(month)}`),
      roundButton('next', 'Следующий месяц', () => go({ name: 'home', month: shiftMonth(month, 1) }))),
    spent.length === 0 && h('p', { class: 'empty' }, 'Расходов за этот месяц нет.'),
    h('ul', { class: 'list' }, spent.map(([name, value]) =>
      h('li', {}, h('button', { type: 'button', class: 'row', onclick: () => go({ name: 'category', category: name, month }) },
        h('span', { class: 'grow' }, h('b', {}, name)), h('strong', {}, sumText(value)), h('span', {}, '›'))))),
    recent.length > 0 && [h('h2', {}, 'Последние операции'), h('ul', { class: 'ops' }, recent.map(operationRow))],
    hint('«+» внизу — записать расход, доход или перевод. Нажмите «У меня есть», чтобы увидеть счета, или раздел, чтобы увидеть траты.'),
  ];
}

function categoryScreen() {
  const list = newestFirst(session.data.operations.filter((o) =>
    o.kind === 'expense' && o.category === view.category && o.date.startsWith(view.month)));
  return [
    header(view.category, { name: 'home', month: view.month }),
    h('section', { class: 'balance' }, h('span', {}, `Потрачено: ${monthName(view.month)}`),
      h('strong', {}, sumText(spending(session.data, view.month)[view.category] ?? {}))),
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
  const screens = { home: homeScreen, accounts: accountsScreen, account: accountScreen, category: categoryScreen, copies: copiesScreen };
  const tabButton = (name, iconName, text) => h('button', {
    type: 'button', 'aria-current': view.name === name && 'page', 'aria-label': text,
    onclick: () => go({ name }),
  }, icon(iconName));
  root.replaceChildren(
    h('main', {}, screens[view.name]()),
    h('nav', {},
      tabButton('home', 'home', 'Главная'),
      h('button', { type: 'button', class: 'add', 'aria-label': 'Добавить операцию', onclick: () => operationForm() }, icon('plus')),
      tabButton('copies', 'restore', 'Копии')));
}

async function start() {
  try {
    const envelope = await store.get('vault');
    root.replaceChildren(envelope ? unlockScreen(envelope) : setupScreen());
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
