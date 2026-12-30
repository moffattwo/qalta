// Регулярные платежи и отчёт за месяц. Без экрана: проверяется тестами.
import { nextMonth, daysBetween, spending } from './core.js';

const key = (s) => String(s ?? '').trim().toLowerCase();
const shift = (date, days) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
const advance = (date, every) => {
  let next = date;
  for (let i = 0; i < (every === 'year' ? 12 : 1); i++) next = nextMonth(next);
  return next;
};

// Эти разделы считаем ежемесячной платой даже после одного раза.
const MONTHLY = ['Подписки', 'Дом и связь'];

// Что повторяется: находим сами по тратам из выписок и уведомлений.
export function detectRecurring(operations, today) {
  const groups = new Map();
  for (const o of operations) {
    if (o.kind !== 'expense' || !o.title || o.category === 'Комиссии') continue;
    if (!groups.has(key(o.title))) groups.set(key(o.title), []);
    groups.get(key(o.title)).push(o);
  }
  const found = [];
  for (const [name, list] of groups) {
    list.sort((a, b) => a.date.localeCompare(b.date));
    const perMonth = new Map();
    for (const o of list) perMonth.set(o.date.slice(0, 7), (perMonth.get(o.date.slice(0, 7)) ?? 0) + 1);
    const last = list.at(-1);
    // Частые покупки (магазин, такси) платежом не считаем.
    if (Math.max(...perMonth.values()) > 2) continue;
    const amounts = list.map((o) => o.amount).sort((a, b) => a - b);
    const usual = amounts[Math.floor(amounts.length / 2)];
    const steady = perMonth.size >= 2 && amounts.every((v) => Math.abs(v - usual) <= usual * 0.15);
    if (!steady && !MONTHLY.includes(last.category)) continue;
    // Давно не платили — значит, отменено.
    if (daysBetween(last.date, today) > 45) continue;
    found.push({ key: name, title: last.title, amount: last.amount, every: 'month', nextDate: nextMonth(last.date), auto: true });
  }
  return found;
}

// Свои платежи плюс найденные; дата сдвигается, когда оплата появилась в записях.
export function paymentList(data, today) {
  const own = (data.payments ?? []).map((p) => {
    let { nextDate } = p;
    const paid = data.operations.filter((o) => o.kind === 'expense' && key(o.title) === key(p.title));
    for (let i = 0; i < 60 && paid.some((o) => o.date >= shift(nextDate, -10) && o.date <= shift(nextDate, 20)); i++) nextDate = advance(nextDate, p.every);
    return { ...p, nextDate };
  });
  const taken = new Set([...own.map((p) => key(p.title)), ...(data.ignored ?? [])]);
  return [...own, ...detectRecurring(data.operations, today).filter((p) => !taken.has(p.key))]
    .map((p) => ({ ...p, days: daysBetween(today, p.nextDate) }))
    .sort((a, b) => a.nextDate.localeCompare(b.nextDate));
}

export const dueLabel = (days) => (days < 0 ? `Просрочено на ${-days} дн.` : days === 0 ? 'Платить сегодня' : days <= 7 ? `Скоро платёж: через ${days} дн.` : `Через ${days} дн.`);

const previous = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
};

// Отчёт за месяц, только тенге.
export function monthReport(data, month) {
  const kzt = new Set(data.accounts.filter((a) => a.currency === 'KZT').map((a) => a.id));
  const of = (m, kind) => data.operations.filter((o) => o.kind === kind && kzt.has(o.accountId) && o.date.startsWith(m));
  const sum = (list) => list.reduce((s, o) => s + o.amount, 0);
  const now = spending(data, month);
  const before = spending(data, previous(month));
  const categories = [...new Set([...Object.keys(now), ...Object.keys(before)])]
    .map((name) => ({ name, spent: now[name]?.KZT ?? 0, change: (now[name]?.KZT ?? 0) - (before[name]?.KZT ?? 0) }))
    .filter((c) => c.spent || c.change)
    .sort((a, b) => b.spent - a.spent);
  return {
    spent: sum(of(month, 'expense')),
    before: sum(of(previous(month), 'expense')),
    income: sum(of(month, 'income')),
    categories,
    biggest: of(month, 'expense').sort((a, b) => b.amount - a.amount).slice(0, 3),
  };
}
