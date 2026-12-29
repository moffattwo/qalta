// Экраны приложения.
import {
  BANKS, CURRENCIES, parseMoney, formatMoney, totals, emptyData,
  newKey, seal, openWithPassword, openWithLock, parseBackup, backupOverdue,
} from './core.js';
import * as store from './store.js';

const root = document.getElementById('root');
const LOCK_AFTER = 2 * 60_000;

// Пока приложение заперто, здесь пусто.
let session = null; // { data, lock, envelope }
let lastBackupAt = null;
let tab = 'accounts';

// ---------- Помощники ----------

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}
const bankOf = (id) => BANKS.find((b) => b.id === id);
const dot = (id) => h('span', { class: 'dot', style: `background:${bankOf(id).color}`, title: bankOf(id).name });
const dateRu = (value) => new Date(value).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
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
  tab = 'accounts';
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

const summary = (data, at) => `${dateRu(at)}, счетов: ${data.accounts.length}`;

// Заменяет текущие данные копией. Всегда спрашивает подтверждение.
function confirmRestore(envelope, data, lock) {
  const apply = async () => {
    try {
      if (session) await store.addSnapshot('before', session.envelope, session.lock, Date.now());
      await store.set('vault', envelope);
      await enter(data, lock, envelope);
    } catch (e) { notice('Не получилось восстановить', e.message); }
  };
  const now = session ? `Сейчас в приложении счетов: ${session.data.accounts.length}. ` : '';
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

// ---------- Счета ----------

function accountForm(account) {
  const select = (name, options, value) => h('select', { name },
    options.map(([v, text]) => h('option', { value: v, selected: v === value }, text)));
  const preview = h('span', {}, dot(account?.bank ?? 'kaspi'));
  const bank = select('bank', BANKS.map((b) => [b.id, b.name]), account?.bank ?? 'kaspi');
  bank.addEventListener('change', () => preview.replaceChildren(dot(bank.value)));
  const initial = account ? formatMoney(account.initial, account.currency).replace(/[^\d,−]/g, '') : '';

  const box = dialog(account ? 'Счёт' : 'Новый счёт', h('div', {},
    form([
      field('Банк', h('span', { class: 'with-dot' }, preview, bank)),
      field('Валюта', select('currency', Object.keys(CURRENCIES).map((c) => [c, `${c} ${CURRENCIES[c]}`]), account?.currency ?? 'KZT')),
      field('Название (можно не писать)', h('input', { name: 'name', value: account?.name ?? '', maxlength: 40, placeholder: 'Например: зарплатный' })),
      field('Начальный остаток', h('input', { name: 'initial', value: initial, inputmode: 'decimal', placeholder: '0' })),
      field('Дата, на которую этот остаток', h('input', { type: 'date', name: 'startDate', value: account?.startDate ?? today(), required: true })),
    ], 'Сохранить', async (f) => {
      const amount = parseMoney(f.get('initial') || '0');
      if (amount === null) throw new Error('Остаток напишите числом, например 15000 или 120,50.');
      if (!f.get('startDate')) throw new Error('Укажите дату.');
      const name = f.get('name').trim();
      if (/\d(?:[ -]?\d){11,}/.test(name)) throw new Error('Не пишите сюда номер карты или счёта.');
      const next = {
        id: account?.id ?? crypto.randomUUID(),
        bank: f.get('bank'), currency: f.get('currency'), name,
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
      onclick: () => confirmBox('Удалить счёт?', `${bankOf(account.bank).name}: ${formatMoney(account.initial, account.currency)}. Счёт исчезнет из списка.`, 'Удалить', async () => {
        try {
          await save({ ...session.data, accounts: session.data.accounts.filter((a) => a.id !== account.id) });
          box.dismiss();
          render();
        } catch (e) { notice('Не удалено', e.message); }
      }),
    }, 'Удалить счёт'),
  ), [{ text: 'Отмена' }]);
}

function accountsScreen() {
  const { accounts } = session.data;
  const sum = totals(accounts);
  const order = (a) => BANKS.findIndex((b) => b.id === a.bank);
  const overdue = backupOverdue(lastBackupAt, Date.now());
  return [
    h('h1', {}, 'Счета'),
    h('p', { class: overdue ? 'backup-date late' : 'backup-date' },
      lastBackupAt ? `Последняя копия: ${dateRu(lastBackupAt)}` : 'Копия ещё не сохранялась'),
    accounts.length > 0 && h('div', { class: 'total' },
      h('span', {}, 'Всего'),
      Object.entries(sum).map(([c, v]) => h('strong', {}, formatMoney(v, c)))),
    accounts.length === 0 && h('p', { class: 'empty' }, 'Пока нет ни одного счёта.'),
    h('ul', { class: 'list' }, [...accounts].sort((a, b) => order(a) - order(b)).map((a) =>
      h('li', {}, h('button', { type: 'button', class: 'row', onclick: () => accountForm(a) },
        dot(a.bank),
        h('span', { class: 'grow' },
          h('b', {}, bankOf(a.bank).name + (a.name ? ` · ${a.name}` : '')),
          h('small', {}, `на ${dateRu(a.startDate)}`)),
        h('strong', {}, formatMoney(a.initial, a.currency)))))),
    h('button', { type: 'button', class: 'primary wide', onclick: () => accountForm() }, '+ Добавить счёт'),
    hint('Добавьте каждый счёт и сколько на нём денег. Нажмите на счёт, чтобы исправить или удалить.'),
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
    h('h1', {}, 'Копии'),
    h('p', {}, lastBackupAt ? `Последняя копия в файл: ${dateRu(lastBackupAt)}` : 'Копия в файл ещё не сохранялась.'),
    h('button', { type: 'button', class: 'primary wide', onclick: saveCopy }, 'Сохранить копию'),
    filePicker(),
    h('h2', {}, 'Автокопии внутри приложения'),
    list,
    h('button', { type: 'button', class: 'wide', onclick: lockApp }, 'Запереть приложение'),
    hint('«Сохранить копию» кладёт зашифрованный файл в телефон. Автокопии спасают от ошибок, но пропадут вместе со значком приложения.'),
  ];
}

// ---------- Общее ----------

function render() {
  const tabButton = (id, text) => h('button', {
    type: 'button', 'aria-current': tab === id && 'page',
    onclick: () => { tab = id; render(); },
  }, text);
  root.replaceChildren(
    h('main', {}, tab === 'accounts' ? accountsScreen() : copiesScreen()),
    h('nav', {}, tabButton('accounts', 'Счета'), tabButton('copies', 'Копии')));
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
