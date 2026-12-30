// Лимиты и советы. Тексты написаны заранее, цифры подставляются из записей.
import { spending, daysBetween } from './core.js';

// Банки, выписки которых программа умеет читать.
const WITH_STATEMENT = ['kaspi', 'halyk', 'freedom', 'forte'];

// Чьи выписки пора загрузить: есть счёт в банке, а загрузки не было 7 дней или вообще.
export const staleStatements = (data, today) => WITH_STATEMENT.filter((bank) => {
  if (!data.accounts.some((a) => a.bank === bank)) return false;
  const last = data.statements?.[bank];
  return !last || daysBetween(last, today) >= 7;
});

export const TONES = { soft: 'Мягкий', strict: 'Строгий', fun: 'С юмором' };

// Это обязательные платежи и переводы: их не сравниваем и не ругаем без лимита.
const FIXED = ['Переводы людям', 'Кредиты', 'Комиссии'];

export function limitState(spent, limit) {
  const ratio = spent / limit;
  return { ratio, left: limit - spent, level: ratio > 1 ? 'over' : ratio >= 0.7 ? 'warn' : 'ok' };
}

const TEXT = {
  over: {
    soft: (c, v) => `«${c}» чуть вышли за лимит: на ${v}. Ничего страшного, притормозим до конца месяца.`,
    strict: (c, v) => `«${c}»: лимит превышен на ${v}. Стоп до конца месяца.`,
    fun: (c, v) => `«${c}»: лимит остался позади на ${v}. Он махал вам рукой.`,
  },
  warn: {
    soft: (c, v) => `«${c}»: осталось ${v}. Тратьте не спеша.`,
    strict: (c, v) => `«${c}»: осталось всего ${v}. Только необходимое.`,
    fun: (c, v) => `«${c}»: осталось ${v}. Режим экономного режиссёра.`,
  },
  pace: {
    soft: (c, v) => `«${c}»: при таком темпе к концу месяца выйдет около ${v}, это больше лимита.`,
    strict: (c, v) => `«${c}»: вы тратите слишком быстро. Прогноз ${v}, лимит будет превышен.`,
    fun: (c, v) => `«${c}»: мчимся к ${v}. Лимит просит сбавить скорость.`,
  },
  grew: {
    soft: (c, v) => `На «${c}» ушло на ${v} больше, чем в прошлом месяце. Стоит взглянуть.`,
    strict: (c, v) => `«${c}»: рост на ${v} к прошлому месяцу. Разберитесь и сократите.`,
    fun: (c, v) => `«${c}» подросли на ${v}. Растут быстрее бамбука.`,
  },
  top: {
    soft: (c, v) => `Больше всего уходит на «${c}»: ${v}.`,
    strict: (c, v) => `Главная статья расходов: «${c}», ${v}. Начните с неё.`,
    fun: (c, v) => `Чемпион месяца: «${c}», ${v}. Аплодисменты и кошелёк в обмороке.`,
  },
  calm: {
    soft: () => 'Всё спокойно. Так держать.',
    strict: () => 'Пока в рамках. Не расслабляйтесь.',
    fun: () => 'Кошелёк доволен и тихо мурлычет.',
  },
  none: {
    soft: () => 'Задайте лимит хотя бы одному разделу, и я буду следить за ним.',
    strict: () => 'Лимитов нет. Без них расходы не контролируются. Задайте.',
    fun: () => 'Лимитов нет: кошелёк живёт без правил. Задайте хоть один.',
  },
};

const previousMonth = (month) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
};

// money — как показывать суммы (например, скрытыми).
export function advise(data, month, today, money) {
  const tone = TONES[data.tone] ? data.tone : 'soft';
  const say = (kind, ...args) => TEXT[kind][tone](...args);
  const current = month === today.slice(0, 7);
  const day = current ? Number(today.slice(8)) : 31;
  const days = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();

  const spent = spending(data, month);
  // Прошлый месяц берём по то же число, чтобы сравнение было честным.
  const before = spending({ ...data, operations: data.operations.filter((o) => Number(o.date.slice(8)) <= day) }, previousMonth(month));

  const over = [];
  const warn = [];
  const limits = Object.entries(data.limits ?? {});
  for (const [name, limit] of limits) {
    const used = spent[name]?.KZT ?? 0;
    const state = limitState(used, limit);
    if (state.level === 'over') over.push(say('over', name, money(-state.left)));
    else if (state.level === 'warn') warn.push(say('warn', name, money(state.left)));
    else if (current && day >= 7 && (used / day) * days > limit) warn.push(say('pace', name, money(Math.round((used / day) * days / 100) * 100)));
  }

  const free = Object.entries(spent).filter(([name, v]) => !FIXED.includes(name) && v.KZT);
  const notes = free
    .map(([name, v]) => [name, v.KZT - (before[name]?.KZT ?? 0), before[name]?.KZT])
    .filter(([, growth, old]) => old && growth >= 500_000 && growth >= old * 0.2)
    .sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([name, growth]) => say('grew', name, money(growth)));
  const top = free.filter(([name]) => name !== 'Другое').sort((a, b) => b[1].KZT - a[1].KZT)[0];
  if (top) notes.push(say('top', top[0], money(top[1].KZT)));

  const level = over.length ? 'over' : warn.length ? 'warn' : 'ok';
  const items = [...over, ...warn, ...notes];
  if (!limits.length) items.push(say('none'));
  else if (level === 'ok') items.unshift(say('calm'));
  return { level, items };
}
