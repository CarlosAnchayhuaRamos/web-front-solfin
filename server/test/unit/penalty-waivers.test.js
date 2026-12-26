const { PenaltyWaiversService } = require('../../src/credits/penalty-waivers.service');
const { accruedPenalty } = require('../../src/credits/credits.lib');
const { CreditsController } = require('../../src/credits/credits.controller');
const creditId = '14fd1686-8b5d-421f-a023-9755daee7ec4';
const input = { requestId: '14fd1686-8b5d-421f-a023-9755daee7ec5', mode: 'PARTIAL', amount: 5, reason: 'Apoyo al cliente' };
const terms = { method: 'CAPPED_SIMPLE', rate: 0.01, capRate: 0.2, fixedDailyAmount: 2, graceDays: 0 };
function setup() {
  const schedule = { id: 'schedule', installmentNo: 1, totalDue: 100, paidAmount: 3, penalty: 10, penaltyPaid: 3, penaltyWaived: 0, penaltyAccruedDays: 0, dueDate: new Date('2099-01-01Z'), status: 'PARCIAL', paidAt: null };
  const credit = { id: creditId, clientId: 'client', status: 'ACTIVO', disbursedAt: new Date(), penaltyTerms: terms, schedules: [schedule] };
  const audits = new Map();
  const tx = { $queryRaw: jest.fn(), credit: { findFirst: jest.fn(async () => credit), update: jest.fn() },
    paymentSchedule: { update: jest.fn(async ({ data }) => Object.assign(schedule, data)), count: jest.fn(async () => 1) },
    auditLog: { findUnique: jest.fn(async ({ where }) => audits.get(where.id)), create: jest.fn(async ({ data }) => audits.set(data.id, data)) },
    creditStatusHistory: { create: jest.fn() }, payment: { create: jest.fn() }, cashMovement: { create: jest.fn() } };
  const db = { appUser: { findFirst: jest.fn(async () => ({ id: 'admin', organizationId: 'org', fullName: 'Admin' })) }, $transaction: jest.fn(async (fn) => fn(tx)) };
  return { service: new PenaltyWaiversService(db), db, tx, schedule, credit };
}
test('partial waiver reduces only pending penalty and records before/after, actor and reason', async () => {
  const { service, tx, schedule } = setup();
  const result = await service.waive(creditId, input, 'admin');
  expect(result.waiver).toMatchObject({ amount: 5, remainingPenalty: 2 });
  expect(schedule).toMatchObject({ totalDue: 100, paidAmount: 3, penaltyPaid: 3, penalty: 5, penaltyWaived: 5 });
  expect(tx.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ actorId: 'admin', action: 'WAIVE_PENALTY', before: { pendingPenalty: 7 }, after: expect.objectContaining({ input, details: [expect.objectContaining({ penaltyBefore: 10, penaltyAfter: 5 })] }) }) });
  expect(tx.payment.create).not.toHaveBeenCalled();
  expect(tx.cashMovement.create).not.toHaveBeenCalled();
});
test('full waiver cannot waive penalty already paid and retry is idempotent', async () => {
  const { service, tx, schedule } = setup();
  const request = { ...input, mode: 'FULL', amount: undefined };
  const first = await service.waive(creditId, request, 'admin');
  const retry = await service.waive(creditId, request, 'admin');
  expect(retry).toEqual(first);
  expect(first.waiver.amount).toBe(7);
  expect(schedule.penalty).toBe(3);
  expect(tx.paymentSchedule.update).toHaveBeenCalledTimes(1);
  await expect(service.waive(creditId, { ...request, reason: 'Otra razon' }, 'admin')).rejects.toThrow('Identificador usado');
});
test('rejects non-admins, excess amounts, invalid amounts and missing reason before writing', async () => {
  const { service, tx, db } = setup();
  for (const change of [{ amount: 8 }, { amount: -1 }, { amount: 1.001 }, { amount: NaN }, { amount: '5' }, { reason: '' }, { mode: 'FULL', amount: 5 }]) {
    await expect(service.waive(creditId, { ...input, ...change }, 'admin')).rejects.toThrow();
  }
  db.appUser.findFirst.mockResolvedValue(null);
  await expect(service.waive(creditId, input, 'cashier')).rejects.toThrow('Solo el administrador');
  expect(tx.paymentSchedule.update).not.toHaveBeenCalled();
});
test('waiving the last debt closes the credit but never fabricates a payment date', async () => {
  const { service, tx, schedule } = setup();
  schedule.paidAmount = 103;
  tx.paymentSchedule.count.mockResolvedValue(0);
  await service.waive(creditId, { ...input, mode: 'FULL', amount: undefined }, 'admin');
  expect(schedule.status).toBe('PAGADO');
  expect(schedule.paidAt).toBeNull();
  expect(tx.credit.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'PAGADO' }) }));
});
test('waived amounts count against the original lifetime cap while future days still accrue', () => {
  const schedule = { dueDate: new Date('2026-01-01Z'), totalDue: 100, paidAmount: 0, penaltyPaid: 0, penalty: 0, penaltyWaived: 10, penaltyAccruedDays: 10, status: 'PENDIENTE' };
  expect(accruedPenalty(schedule, terms, new Date('2026-01-12Z'))).toBe(1);
  expect(accruedPenalty(schedule, terms, new Date('2026-03-01Z'))).toBe(10);
  expect(accruedPenalty({ ...schedule, penaltyWaived: 20 }, terms, new Date('2026-03-01Z'))).toBe(0);
});
test('endpoint requires ADMIN and derives actor from authenticated session', async () => {
  const service = { findApprovedByClient: jest.fn(async () => []) };
  const waivers = { waive: jest.fn(async () => ({ clientId: 'client', waiver: {} })) };
  const controller = new CreditsController(service, {}, waivers);
  await controller.waivePenalty(creditId, input, { sub: 'admin' });
  expect(waivers.waive).toHaveBeenCalledWith(creditId, input, 'admin');
  expect(Reflect.getMetadata('roles', controller.waivePenalty)).toEqual(['ADMIN']);
});

test('allocation uses oldest pending installments and excludes settled schedules', async () => {
  const { service, tx, credit, schedule } = setup();
  credit.schedules.push({ ...schedule, id: 'second', installmentNo: 2, penalty: 8, penaltyPaid: 0 });
  credit.schedules.push({ ...schedule, id: 'settled', installmentNo: 3, status: 'PAGADO', penalty: 99 });
  const result = await service.waive(creditId, { ...input, amount: 10 }, 'admin');
  expect(result.waiver.remainingPenalty).toBe(5);
  expect(tx.paymentSchedule.update.mock.calls.map(([arg]) => [arg.where.id, arg.data.penaltyWaived])).toEqual([['schedule', 7], ['second', 3]]);
});

test('startup loads persisted cutoff, preserves inactive state and rejects corrupt data', async () => {
  const { service, db } = setup();
  const { businessCalendarCutoff, configureBusinessCalendar } = require('../../src/credits/business-calendar');
  try {
    db.auditLog = { findFirst: jest.fn(async () => ({ after: { cutoff: '2026-12-12T00:00:00.000Z' } })) };
    await expect(service.onModuleInit()).resolves.toBeUndefined();
    expect(businessCalendarCutoff().toISOString()).toBe('2026-12-12T00:00:00.000Z');
    await service.onModuleInit();
    expect(businessCalendarCutoff().toISOString()).toBe('2026-12-12T00:00:00.000Z');
    db.auditLog.findFirst.mockResolvedValueOnce({ after: {} });
    await expect(service.onModuleInit()).rejects.toThrow('requiere revision');
    db.auditLog.findFirst.mockResolvedValueOnce(null);
    await service.onModuleInit();
    expect(businessCalendarCutoff()).toBeNull();
  } finally {
    configureBusinessCalendar(null);
  }
});
