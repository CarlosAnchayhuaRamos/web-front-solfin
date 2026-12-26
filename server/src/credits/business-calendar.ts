const Holidays: typeof import('date-holidays').default = require('date-holidays');

const holidays = new Holidays('PE', { types: ['public'] });
const holidayYears = new Map<number, Set<string>>();
const dayMs = 86_400_000;

let activationDate: Date | null = null;

export const configureBusinessCalendar = (value: string | null) => {
  if (value === null) { activationDate = null; return; }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error('La fecha interna de activacion del calendario no es valida');
  }
  activationDate = date;
};

export const businessCalendarCutoff = () => activationDate ? new Date(activationDate) : null;

export const isCollectionDay = (date: Date) => {
  if (date.getUTCDay() === 0) return false;
  const year = date.getUTCFullYear();
  let dates = holidayYears.get(year);
  if (!dates) {
    dates = new Set(holidays.getHolidays(year).filter((holiday) => holiday.type === 'public').map((holiday) => holiday.date.slice(0, 10)));
    holidayYears.set(year, dates);
  }
  return !dates.has(date.toISOString().slice(0, 10));
};

export const collectionDueDate = (dueDate: Date) => {
  const cutoff = businessCalendarCutoff();
  const date = new Date(dueDate);
  if (!cutoff || date < cutoff) return date;
  while (!isCollectionDay(date)) date.setUTCDate(date.getUTCDate() + 1);
  return date;
};

export const chargeablePenaltyDays = (dueDate: Date, graceDays: number, today: Date) => {
  const cutoff = businessCalendarCutoff();
  const due = collectionDueDate(dueDate);
  const start = new Date(due.getTime() + (graceDays + 1) * dayMs);
  if (start > today) return 0;
  if (!cutoff || today < cutoff) return Math.floor((today.getTime() - start.getTime()) / dayMs) + 1;
  // Preserve all elapsed days before activation; only subsequent days use the new calendar.
  let count = Math.max(0, Math.floor((cutoff.getTime() - start.getTime()) / dayMs));
  const date = new Date(Math.max(start.getTime(), cutoff.getTime()));
  while (date <= today) {
    if (isCollectionDay(date)) count += 1;
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return count;
};
