const { isCollectionDay, collectionDueDate, businessCalendarCutoff } = require('../../src/credits/business-calendar');
const { penaltyDays, accruedPenalty, creditDueDate } = require('../../src/credits/credits.lib');
const date = (value) => new Date(`${value}T00:00:00Z`);
const previousCutoff = process.env.PENALTY_BUSINESS_DAYS_FROM;
beforeEach(() => { process.env.PENALTY_BUSINESS_DAYS_FROM = '2026-12-12'; });
afterAll(() => {
  if (previousCutoff === undefined) delete process.env.PENALTY_BUSINESS_DAYS_FROM;
  else process.env.PENALTY_BUSINESS_DAYS_FROM = previousCutoff;
});

test('Saturdays open, Sundays and national holidays closed, no optional or regional closures', () => {
  expect(isCollectionDay(date('2026-12-12'))).toBe(true);
  expect(isCollectionDay(date('2026-12-13'))).toBe(false);
  for (const day of ['2026-01-01','2026-04-02','2026-04-03','2026-05-01','2026-06-07','2026-06-29','2026-07-23','2026-07-28','2026-07-29','2026-08-06','2026-08-30','2026-10-08','2026-11-01','2026-12-08','2026-12-09','2026-12-25']) {
    expect(isCollectionDay(date(day))).toBe(false);
  }
  expect(isCollectionDay(date('2026-06-24'))).toBe(true);
  expect(isCollectionDay(date('2026-01-02'))).toBe(true);
});

test('cutoff preserves historical days and excludes only closures from activation', () => {
  expect(penaltyDays(date('2026-12-01'), 0, date('2026-12-11'))).toBe(10);
  expect(penaltyDays(date('2026-12-01'), 0, date('2026-12-13'))).toBe(11);
  expect(penaltyDays(date('2026-12-01'), 0, date('2026-12-14'))).toBe(12);
  expect(penaltyDays(date('2026-12-24'), 0, date('2026-12-25'))).toBe(0);
  expect(penaltyDays(date('2026-12-24'), 0, date('2026-12-26'))).toBe(1);
});

test('closed due dates shift before grace; future daily, weekly and monthly dates respect calendar', () => {
  expect(collectionDueDate(date('2026-12-25'))).toEqual(date('2026-12-26'));
  expect(collectionDueDate(date('2026-12-08'))).toEqual(date('2026-12-08'));
  expect(penaltyDays(date('2026-12-25'), 1, date('2026-12-28'))).toBe(1);
  expect(creditDueDate('DAILY', 1, date('2026-12-24'))).toEqual(date('2026-12-26'));
  expect(creditDueDate('DAILY', 2, date('2026-12-24'))).toEqual(date('2026-12-28'));
  expect(creditDueDate('WEEKLY', 1, date('2026-12-18'))).toEqual(date('2026-12-26'));
  expect(creditDueDate('MONTHLY', 1, date('2026-12-25'))).toEqual(date('2026-12-26'));
  expect(creditDueDate('MONTHLY', 2, date('2026-12-25'))).toEqual(date('2027-01-25'));
});

test('partial payments and waiver checkpoints accrue only new chargeable days', () => {
  const terms = { method: 'SIMPLE', rate: 0.01, capRate: 0.2, fixedDailyAmount: 1, graceDays: 0 };
  const schedule = { dueDate: date('2026-12-01'), totalDue: 100, paidAmount: 50, penalty: 10, penaltyPaid: 0, penaltyWaived: 0, penaltyAccruedDays: 10, status: 'PARCIAL' };
  expect(accruedPenalty(schedule, terms, date('2026-12-13'))).toBe(10.5);
  expect(accruedPenalty({ ...schedule, penalty: 0, penaltyWaived: 10.5, penaltyAccruedDays: 11 }, terms, date('2026-12-14'))).toBe(0.5);
});

test('invalid activation date fails rather than changing calculation silently', () => {
  process.env.PENALTY_BUSINESS_DAYS_FROM = '2026-02-30';
  expect(() => businessCalendarCutoff()).toThrow('fecha');
});
