const { CreditsService } = require('../../src/credits/credits.service');

const makeService = () => {
  const schedule = { id: 'schedule', dueDate: new Date('2099-01-01Z'), installmentNo: 1, totalDue: 100, paidAmount: 0, penalty: 0, penaltyPaid: 0, penaltyAccruedDays: 0, status: 'PENDIENTE' };
  const receipts = new Map();
  const calls = [];
  const tx = {
    $queryRaw: jest.fn(async () => { calls.push('lock'); }),
    credit: {
      findFirst: jest.fn(async () => { calls.push('read-credit'); return { id: 'credit', clientId: 'client', code: 'CRE-1', status: 'ACTIVO', paymentFrequency: 'MONTHLY', penaltyTerms: { method: 'SIMPLE', rate: 0.01, graceDays: 0, capRate: 0.1, fixedDailyAmount: 1 }, client: { dni: '12345678', firstName: 'Test', lastName: 'Client' } }; }),
      update: jest.fn(),
    },
    paymentReceipt: { findUnique: jest.fn(async ({ where }) => receipts.get(where.id)), create: jest.fn(async ({ data }) => { receipts.set(data.id, data); }) },
    paymentSchedule: {
      findFirst: jest.fn(async () => null),
      findMany: jest.fn(async () => [{ ...schedule }]),
      update: jest.fn(async ({ data }) => Object.assign(schedule, data)),
      count: jest.fn(async () => schedule.status === 'PAGADO' ? 0 : 1),
    },
    cashSession: { findFirst: jest.fn(async () => ({ id: 'cash', user: { fullName: 'Cashier' } })), findUnique: jest.fn(async () => ({ status: 'OPEN' })) },
    payment: { create: jest.fn(async () => ({ id: 'payment' })), findFirst: jest.fn(async () => ({ paidAt: new Date('2026-11-30T13:59:02Z') })) },
    cashMovement: { create: jest.fn() }, creditStatusHistory: { create: jest.fn() },
    auditLog: { create: jest.fn() },
  };
  const prisma = { $transaction: jest.fn(async (run) => run(tx)) };
  const service = new CreditsService(prisma);
  service.getOrganization = async () => ({ id: 'org' });
  service.findApprovedByClient = async () => [];
  return { service, tx, calls, schedule };
};
const input = { amount: 50, userId: 'cashier', requestId: '00000000-0000-4000-8000-000000000001' };

test('decimal total with penalty closes a fully paid installment', async () => {
  const { service, schedule } = makeService();
  Object.assign(schedule, { totalDue: 44.1, paidAmount: 10.81, penalty: 1.38 });
  service.calculatePenalty = () => 1.38;
  await service.payInstallments('credit', { ...input, amount: 34.67 });
  expect(schedule.paidAmount).toBe(45.48);
  expect(schedule.status).toBe('PAGADO');
});

test('settled partial installment is repaired without creating a zero payment', async () => {
  const { service, tx, schedule } = makeService();
  const settled = { ...schedule, id: 'settled', totalDue: 44.1, paidAmount: 45.48, penalty: 1.38, penaltyPaid: 1.38, status: 'PARCIAL' };
  tx.paymentSchedule.findMany.mockResolvedValue([settled, { ...schedule, installmentNo: 2 }]);
  service.calculatePenalty = (item) => Number(item.penalty);
  const result = await service.payInstallments('credit', { ...input, amount: 25 });
  expect(tx.payment.create).toHaveBeenCalledTimes(1);
  expect(tx.payment.create).toHaveBeenCalledWith({ data: expect.objectContaining({ amount: 25, paymentScheduleId: 'schedule' }) });
  expect(tx.cashMovement.create).toHaveBeenCalledTimes(1);
  expect(tx.paymentSchedule.update).toHaveBeenCalledWith({ where: { id: 'settled' }, data: { status: 'PAGADO', paidAt: new Date('2026-11-30T13:59:02Z') } });
  expect(result.voucher.scheduleNumbers).toEqual([2]);
});

test('retrying same receipt returns original voucher without collecting again', async () => {
  const { service, tx, calls, schedule } = makeService();
  const first = await service.payInstallments('credit', input);
  const retry = await service.payInstallments('credit', input);
  expect(retry.voucher).toEqual(first.voucher);
  expect(tx.payment.create).toHaveBeenCalledTimes(1);
  expect(tx.cashMovement.create).toHaveBeenCalledTimes(1);
  expect(schedule.paidAmount).toBe(50);
  expect(tx.payment.create).toHaveBeenCalledWith({ data: expect.objectContaining({ baseAmount: 50, penaltyAmount: 0 }) });
  expect(tx.paymentReceipt.create).toHaveBeenCalledWith({ data: expect.objectContaining({ payments: { connect: [{ id: 'payment' }] } }) });
  expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
  expect(calls.slice(0, 2)).toEqual(['lock', 'read-credit']);
});

test('receipt key cannot be reused for different amount', async () => {
  const { service, tx } = makeService();
  await service.payInstallments('credit', input);
  await expect(service.payInstallments('credit', { ...input, amount: 20 })).rejects.toThrow('ya usado');
  expect(tx.payment.create).toHaveBeenCalledTimes(1);
});

test('paying remaining balance closes the credit and records history', async () => {
  const { service, tx } = makeService();
  await service.payInstallments('credit', { ...input, amount: 100 });
  expect(tx.credit.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'PAGADO' }) }));
  expect(tx.creditStatusHistory.create).toHaveBeenCalledTimes(1);
});

test('closed cash session prevents all payment writes', async () => {
  const { service, tx } = makeService();
  tx.cashSession.findUnique.mockResolvedValue({ status: 'CLOSED' });
  await expect(service.payInstallments('credit', input)).rejects.toThrow('cerrada');
  expect(tx.payment.create).not.toHaveBeenCalled();
});

test('partial penalty payment preserves base-first allocation in the receipt', async () => {
  const { service, tx } = makeService();
  service.calculatePenalty = () => 10;
  tx.paymentSchedule.findFirst.mockResolvedValue({ dueDate: new Date('2099-01-02T00:00:00Z') });
  const result = await service.payInstallments('credit', { ...input, amount: 105 });
  expect(result.voucher.penaltyPaid).toBe(5);
  expect(result.voucher.nextDueDate).toBe('2099-01-02');
  expect(tx.payment.create).toHaveBeenCalledWith({ data: expect.objectContaining({ amount: 105, baseAmount: 100, penaltyAmount: 5 }) });
});

test('one cash collection links every covered installment to one receipt', async () => {
  const { service, tx, schedule } = makeService();
  tx.paymentSchedule.findMany.mockResolvedValue([schedule, { ...schedule, id: 'schedule-2', installmentNo: 2 }]);
  tx.payment.create.mockResolvedValueOnce({ id: 'payment-1' }).mockResolvedValueOnce({ id: 'payment-2' });
  await service.payInstallments('credit', { ...input, amount: 150 });
  expect(tx.payment.create.mock.calls.map(([arg]) => arg.data.amount)).toEqual([100, 50]);
  expect(tx.paymentReceipt.create).toHaveBeenCalledWith({ data: expect.objectContaining({
    amount: 150, payments: { connect: [{ id: 'payment-1' }, { id: 'payment-2' }] },
  }) });
  expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
});
