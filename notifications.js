// Разбор Banks.txt: «дата + уведомление банка». Читаются только виды, образцы которых есть;
// остальное не угадываем, а показываем как непонятое.
import { parseMoney } from './core.js';
import { planImport } from './statements.js';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const HEAD = /^\s*(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{4})\s+at\s+(\d{1,2}):(\d\d)(?:\s*([AP])\.?M\.?)?(.*)$/i;
const SUM = '(\\d[\\d\\s]*(?:[.,]\\d\\d)?)';
const KASPI = new RegExp(`^Kaspi Gold Пополнение: ${SUM} ?₸ (.*?)(?: С ([^₸]+? Bank))? Доступно: ${SUM} ?₸$`);
const SENT = new RegExp(`^Вы перевели: ${SUM} ?₸ (.+)$`);

const two = (n) => String(n).padStart(2, '0');

function records(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const m = HEAD.exec(line);
    const month = m ? MONTHS.indexOf(m[2].toLowerCase()) + 1 : 0;
    if (month) {
      const hour = m[6] ? (Number(m[4]) % 12) + (m[6].toUpperCase() === 'P' ? 12 : 0) : Number(m[4]);
      out.push({ date: `${m[3]}-${two(month)}-${two(m[1])}`, time: `${two(hour)}:${m[5]}`, body: m[7] });
    } else if (out.length) out.at(-1).body += ` ${line}`;
  }
  for (const r of out) r.body = r.body.replace(/[\u200b-\u200f\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  for (const r of out) {
    const start = APP.exec(r.body);
    if (start) { r.app = APPS[start[1]]; r.body = r.body.slice(start[0].length); }
    const end = APP_END.exec(r.body);
    if (end) { r.app = APPS[end[1]]; r.body = r.body.slice(0, -end[0].length); }
  }
  return out.filter((r) => r.body);
}

const tidyName = (s) => s.replace(/[\s.:]+$/, '.').replace(/\d(?:[ -]?\d){11,}/g, '…').slice(0, 60);

// Имя приложения: команда дописывает его в конце уведомления (или в начале строки).
const APP = /^(Kaspi\.kz|Halyk|Freedom|ForteApp)[\s:]+/;
const APP_END = /\s*(Kaspi\.kz|Halyk|Freedom|ForteApp)$/;
const APPS = { 'Kaspi.kz': 'kaspi', Halyk: 'halyk', Freedom: 'freedom', ForteApp: 'forte' };

function understand({ body, app }) {
  let m = KASPI.exec(body);
  if (m && (!app || app === 'kaspi')) return { bank: 'kaspi', amount: parseMoney(m[1]), title: tidyName(m[2]), own: Boolean(m[3]), after: parseMoney(m[4]) };
  m = SENT.exec(body);
  // Название банка в файл не попадает. Такой текст присылает Halyk.
  if (m && (!app || app === 'halyk')) return { bank: 'halyk', amount: -parseMoney(m[1]), title: tidyName(m[2]), own: true, person: true };
  return null;
}

export function parseNotifications(text) {
  const times = new Map(); // одинаковые строки различаем по порядку
  const found = [];
  const unknown = [];
  for (const r of records(text)) {
    const plain = `${r.date} ${r.time} ${r.body}`;
    times.set(plain, (times.get(plain) ?? 0) + 1);
    const what = understand(r);
    if (what && what.amount) found.push({ ...what, date: r.date, time: r.time, key: `${plain} #${times.get(plain)}` });
    else unknown.push(r);
  }
  return { found, unknown };
}

// Берём только новые строки и не повторяем то, что уже пришло из выписки или записано руками.
export function planNotifications(data, found, newId = () => crypto.randomUUID()) {
  const seen = new Set(data.seen ?? []);
  const fresh = found.filter((f) => !seen.has(f.key));
  let accounts = [...data.accounts];
  let operations = [...data.operations];
  const added = [];
  const created = [];
  let skipped = 0;
  for (const bank of ['kaspi', 'halyk']) {
    const rows = fresh.filter((f) => f.bank === bank);
    if (!rows.length) continue;
    const exists = accounts.find((a) => a.bank === bank && a.currency === 'KZT');
    const opening = rows[0].after === undefined ? 0 : rows[0].after - rows[0].amount;
    const plan = planImport({ ...data, accounts, operations }, { bank, currency: 'KZT', opening, closing: null, rows, source: 'notification' }, newId);
    // Начальный остаток уже существующего счёта по уведомлениям не меняем.
    if (!exists) {
      accounts.push({ ...plan.account, guessed: true });
      created.push(bank);
    }
    const replaced = new Set(plan.operations);
    // Пара перевода могла быть добавлена только что, из этого же файла.
    for (let i = added.length - 1; i >= 0; i--) if (operations.includes(added[i]) && !replaced.has(added[i])) added.splice(i, 1);
    operations = [...plan.operations, ...plan.added];
    added.push(...plan.added);
    skipped += plan.skipped;
  }
  return { accounts, operations, added, created, skipped, seen: [...seen, ...fresh.map((f) => f.key)], fresh: fresh.length };
}
