// Чтение выписок банков и сверка с записями. Без экрана: проверяется тестами.
// Страница PDF — это список кусочков текста { x, y, s } (y растёт снизу вверх).
import { parseMoney, guessCategory } from './core.js';

const clean = (s) => s.replace(/\s+/g, ' ').trim();
const isoDate = (s) => {
  const m = /^(\d\d)\.(\d\d)\.(\d\d(?:\d\d)?)$/.exec(s.trim());
  return m ? `${m[3].length === 2 ? '20' : ''}${m[3]}-${m[2]}-${m[1]}` : null;
};
const noLongNumbers = (s) => s.replace(/\d(?:[ -]?\d){11,}/g, '…');

// Кусочки одной высоты — одна строка.
function lines(items) {
  const rows = [];
  for (const it of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const row = rows.at(-1);
    if (row && Math.abs(row.y - it.y) < 3) row.items.push(it);
    else rows.push({ y: it.y, items: [it] });
  }
  for (const r of rows) r.text = clean(r.items.sort((a, b) => a.x - b.x).map((i) => i.s).join(' '));
  return rows;
}
const allText = (pages) => pages.flatMap((p) => lines(p).map((l) => l.text)).join('\n');

export function detectBank(pages) {
  const text = allText(pages);
  if (/по Kaspi Gold/i.test(text)) return 'kaspi';
  if (/halykbank\.kz|Народный Банк Казахстана/i.test(text)) return 'halyk';
  if (/bankffin\.kz|Фридом Банк Казахстан"/i.test(text)) return 'freedom';
  if (/АО «ForteBank»|fortebank\.com/i.test(text)) return 'forte';
  return null;
}

const amountOf = (s) => parseMoney(s.replace(/[₸$€]|KZT|USD|EUR/g, '').replace(/^\+\s*/, '').replace(/^-\s*/, '-'));
// «50,000.00» — запятая разделяет тысячи.
const englishAmount = (s) => amountOf(s.replace(/,/g, ''));

// ---------- Kaspi: вся операция в одной строке, длинное название переносится ниже ----------
function kaspi(pages) {
  const rows = [];
  for (const page of pages) {
    let last = null;
    for (const line of lines(page)) {
      const [first, sum, type, ...rest] = line.items;
      const date = first && first.x < 100 ? isoDate(first.s) : null;
      if (date && sum && /₸/.test(sum.s) && type) {
        last = { date, amount: amountOf(sum.s), type: clean(type.s), details: clean(rest.map((i) => i.s).join(' ')), y: line.y };
        rows.push(last);
      } else if (last && first.x > 290 && last.y - line.y < 20) {
        last.details = clean(`${last.details} ${line.text}`);
        last.y = line.y;
      }
    }
  }
  const text = allText(pages);
  const balances = [...text.matchAll(/^Доступно на \d\d\.\d\d\.\d\d \+ ([\d ,]+) ₸/gm)].map((m) => amountOf(m[1]));
  return {
    currency: 'KZT', opening: balances[0] ?? null, closing: balances.at(-1) ?? null,
    rows: rows.map((r) => ({
      date: r.date, amount: r.amount, title: r.details,
      person: r.type === 'Перевод' || (r.type === 'Пополнение' && !/Bank/i.test(r.details)),
      own: /(Halyk|Freedom|Forte|Alatau).*Bank/i.test(r.details),
    })),
  };
}

// ---------- Halyk: дата сверху, описание в несколько строк под ней ----------
function halyk(pages) {
  const rows = [];
  for (const page of pages) {
    const anchors = page.filter((i) => i.x < 60 && isoDate(i.s)).sort((a, b) => b.y - a.y);
    anchors.forEach((anchor, n) => {
      const floor = Math.max(anchors[n + 1]?.y ?? 0, anchor.y - 45);
      const same = page.filter((i) => Math.abs(i.y - anchor.y) < 3);
      const column = (from, to) => same.find((i) => i.x >= from && i.x < to)?.s;
      const income = column(310, 375);
      const expense = column(375, 440);
      if (income == null || expense == null) return;
      const cell = page.filter((i) => i.x >= 100 && i.x < 215 && i.y <= anchor.y + 2 && i.y > floor + 2);
      const what = clean(lines(cell).map((l) => l.text).join(' '));
      const account = page.filter((i) => i.x >= 480 && i.y <= anchor.y + 2 && i.y > floor + 2).map((i) => i.s).join(' ');
      rows.push({
        date: isoDate(anchor.s),
        amount: amountOf(income) + amountOf(expense),
        fee: Math.abs(amountOf(column(440, 480) ?? '0') ?? 0),
        currency: /\(USD\)/.test(account) ? 'USD' : /\(EUR\)/.test(account) ? 'EUR' : 'KZT',
        title: what.replace(/^Операция оплаты у коммерсанта /, '').replace(/^Поступление на счет /, ''),
        person: /^Перевод на другую карту/.test(what),
        own: /OpenAPI перевод|Перевод на другую карту|cash-in/i.test(what),
      });
    });
  }
  const text = allText(pages);
  const balanceOf = (label) => {
    const m = new RegExp(`${label}: (-?[\\d ]+,\\d\\d) KZT`).exec(text);
    return m ? amountOf(m[1]) : null;
  };
  return { currency: 'KZT', opening: balanceOf('Входящий остаток'), closing: balanceOf('Исходящий остаток'), rows };
}

// Ячейки с выравниванием по центру (Freedom, Forte): строки описания стоят выше и ниже даты.
function blocks(items) {
  const out = [];
  for (const line of lines(items)) {
    const block = out.at(-1);
    if (block && block.bottom - line.y < 14) { block.bottom = line.y; block.text += ` ${line.text}`; }
    else out.push({ top: line.y, bottom: line.y, text: line.text });
  }
  return out;
}
const blockAt = (list, y) => clean(list.find((b) => y <= b.top + 4 && y >= b.bottom - 4)?.text ?? '');

// ---------- Freedom ----------
function freedom(pages) {
  const rows = [];
  for (const page of pages) {
    const details = blocks(page.filter((i) => i.x >= 370));
    for (const anchor of page.filter((i) => i.x < 120 && isoDate(i.s))) {
      const same = page.filter((i) => Math.abs(i.y - anchor.y) < 3);
      const sum = same.find((i) => i.x > 150 && i.x < 260)?.s;
      const currency = same.find((i) => /^(KZT|USD|EUR|RUB|TRY|AED|CNY)$/.test(i.s.trim()))?.s.trim();
      const type = same.find((i) => i.x >= 290 && i.x < 370)?.s;
      if (!sum || !currency || !type) continue;
      const text = blockAt(details, anchor.y);
      const shop = /(?:ТОО|АО|ИП)\s+"([^"]+)"/.exec(text)?.[1];
      rows.push({
        date: isoDate(anchor.s), amount: englishAmount(sum), currency,
        title: shop ?? clean(type), person: false,
        own: /Пополнение|Перевод/.test(type),
      });
    }
  }
  const m = /KZ\w+KZT KZT ([\d,]+\.\d\d) ₸/.exec(allText(pages));
  return { currency: 'KZT', opening: null, closing: m ? englishAmount(m[1]) : null, rows };
}

// ---------- Forte ----------
function forte(pages) {
  const rows = [];
  for (const page of pages) {
    const details = blocks(page.filter((i) => i.x >= 300));
    const types = blocks(page.filter((i) => i.x >= 180 && i.x < 300));
    for (const anchor of page.filter((i) => i.x < 90 && isoDate(i.s))) {
      const sum = page.find((i) => i.x > 90 && i.x < 200 && Math.abs(i.y - anchor.y) < 9 && /^-?[\d.]+ KZT$/.test(i.s.trim()));
      if (!sum) continue;
      const text = blockAt(details, anchor.y);
      const type = blockAt(types, anchor.y);
      // Под суммой в тенге — сколько это было в валюте покупки: «(47.88 USD)».
      const fx = page.filter((i) => i.x > 90 && i.x < 200 && Math.abs(i.y - anchor.y) < 9)
        .map((i) => /^\((\d[\d.]*) ([A-Z]{3})\)$/.exec(i.s.trim())).find(Boolean);
      const incomingFrom = /перевода от (.+)$/.exec(text)?.[1];
      rows.push({
        date: isoDate(anchor.s), amount: amountOf(sum.s),
        ...(fx && { original: { amount: amountOf(fx[1]), currency: fx[2] } }),
        title: incomingFrom ?? (type === 'Покупка' ? text.split(',')[0] : type),
        mcc: /MCC: (\d{4})/.exec(text)?.[1],
        person: type === 'Перевод',
        own: /быстрых платежей/.test(text),
      });
    }
  }
  const m = /Доступно на [\d.]+: ([\d.]+) KZT/.exec(allText(pages));
  return { currency: 'KZT', opening: null, closing: m ? amountOf(m[1]) : null, rows };
}

const PARSERS = { kaspi, halyk, freedom, forte };

export function parseStatement(pages) {
  const bank = detectBank(pages);
  if (!bank) throw new Error('Не узнаю эту выписку. Пока читаю Kaspi, Halyk, Freedom и Forte.');
  const result = PARSERS[bank](pages);
  // Только тенге: для других валют нужен пример такой выписки.
  const foreignRows = result.rows.filter((r) => r.currency && r.currency !== result.currency)
    .map((r) => ({ date: r.date, amount: r.amount, currency: r.currency, title: noLongNumbers(r.title).slice(0, 60) }));
  const foreign = foreignRows.length;
  result.rows = result.rows.filter((r) => !r.currency || r.currency === result.currency)
    .map((r) => ({ ...r, title: noLongNumbers(r.title).slice(0, 60) }));
  if (!result.rows.length) throw new Error('В выписке не нашлось операций. Возможно, банк изменил её вид.');
  if (result.rows.some((r) => r.amount === null)) throw new Error('Не получилось прочитать одну из сумм. Ничего не добавлено.');
  return { bank, foreign, foreignRows, ...result };
}

// ---------- Что добавить в записи ----------

const MCC = { 4121: 'Такси', 4111: 'Транспорт', 4112: 'Транспорт', 5541: 'Транспорт', 5411: 'Продукты', 5812: 'Кафе', 5814: 'Кафе', 4511: 'Билеты', 7011: 'Отель', 5912: 'Здоровье', 4814: 'Дом и связь' };
const shift = (date, days) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);

// Как операция меняет остаток счёта: [дата, сумма со знаком].
function effect(o, accountId) {
  if (o.kind === 'transfer') {
    if (o.accountId === accountId) return [o.date, -o.amount];
    if (o.toAccountId === accountId) return [o.toDate ?? o.date, o.toAmount];
    return null;
  }
  if (o.accountId !== accountId) return null;
  return [o.date, ['income', 'adjust', 'collect'].includes(o.kind) ? o.amount : -o.amount];
}

export function planImport(data, statement, newId = () => crypto.randomUUID()) {
  const { bank, currency, rows } = statement;
  const existing = data.accounts.find((a) => a.bank === bank && a.currency === currency);
  const net = rows.reduce((s, r) => s + r.amount - (r.fee ?? 0), 0);
  const first = rows.reduce((d, r) => (r.date < d ? r.date : d), rows[0].date);
  const last = rows.reduce((d, r) => (r.date > d ? r.date : d), rows[0].date);
  const opening = statement.opening ?? (statement.closing !== null ? statement.closing - net : 0);

  let account = existing ?? { id: newId(), bank, currency, name: '', initial: opening, startDate: first };
  // Выписка начинается раньше счёта — переносим начало счёта назад.
  if (existing && statement.source !== 'notification' && (first < existing.startDate || (existing.guessed && first === existing.startDate))) {
    const { guessed, ...rest } = existing;
    account = { ...rest, initial: opening, startDate: first };
  }

  // Что уже записано (вручную, из уведомлений или прошлой выписки), не добавляем снова.
  const source = statement.source ?? 'statement';
  const pool = data.operations.map((o) => ({ o, e: effect(o, account.id), used: false })).filter((x) => x.e);
  const take = (date, amount) => {
    const found = pool.find((x) => !x.used && x.e[0] === date && x.e[1] === amount);
    if (found) found.used = true;
    return found;
  };
  // Сначала все точные совпадения, чтобы «похожие» их не заняли.
  const exact = rows.map((r) => ({ fee: Boolean(r.fee) && take(r.date, -r.fee), main: r.amount ? take(r.date, r.amount) : undefined }));
  // Та же сумма в соседние дни из другого источника — возможно, та же операция.
  const near = (date, amount) => {
    const found = pool.find((x) => !x.used && x.e[1] === amount && x.o.kind !== 'adjust' && x.o.source !== source
      && x.e[0] >= shift(date, -2) && x.e[0] <= shift(date, 2));
    if (found) found.used = true;
    return found?.e[0];
  };

  // Покупка уже записана в тенге (из уведомления или руками) — дописываем ей сумму в валюте.
  const fx = new Map(rows.flatMap((r, i) => (r.original && exact[i].main ? [[exact[i].main.o, r.original]] : [])));
  let operations = data.operations.map((o) => (fx.has(o) ? { ...o, original: fx.get(o) } : o));
  const added = [];
  let skipped = 0;
  const base = (date) => ({ id: newId(), accountId: account.id, date, source });
  rows.forEach((r, index) => {
    if (r.fee) {
      if (exact[index].fee) skipped++;
      else {
        const maybe = near(r.date, -r.fee);
        added.push({ ...base(r.date), kind: 'expense', amount: r.fee, title: 'Комиссия банка', category: 'Комиссии', ...(maybe && { maybe }) });
      }
    }
    if (!r.amount) return;
    if (exact[index].main) { skipped++; return; }
    const maybe = near(r.date, r.amount);
    const amount = Math.abs(r.amount);
    const out = r.amount < 0;

    // Вторая сторона перевода между своими счетами уже есть в записях?
    const pair = !maybe && r.own && operations.find((o) => o.own && o.accountId !== account.id && o.amount === amount
      && o.kind === (out ? 'income' : 'expense') && o.date >= shift(r.date, -1) && o.date <= shift(r.date, 1)
      && data.accounts.find((a) => a.id === o.accountId)?.currency === currency);
    if (pair) {
      const [from, to] = out ? [{ accountId: account.id, date: r.date }, pair] : [pair, { accountId: account.id, date: r.date }];
      operations = operations.filter((o) => o !== pair);
      added.push({ id: newId(), kind: 'transfer', accountId: from.accountId, toAccountId: to.accountId, amount, toAmount: amount, date: from.date, toDate: to.date, source, ...(r.time && { time: r.time }) });
      return;
    }

    const op = { ...base(r.date), kind: out ? 'expense' : 'income', amount, title: r.title };
    if (r.time) op.time = r.time;
    if (r.original) op.original = r.original;
    if (r.own) op.own = true;
    if (out) {
      op.category = data.rules?.[r.title.toLowerCase()] ?? guessCategory(r.title, data.rules) ?? MCC[r.mcc]
        ?? (/кредит|ЖилстройСбер|Отбасы/i.test(r.title) ? 'Кредиты' : r.person || r.own ? 'Переводы людям' : 'Другое');
    }
    if (maybe) op.maybe = maybe;
    added.push(op);
  });
  return { account, isNew: !existing, operations, added, skipped, first, last };
}
