const { PaymentHistoryService } = require('../../src/credits/payment-history.service');
const { CreditsController } = require('../../src/credits/credits.controller');
const creditId = '14fd1686-8b5d-421f-a023-9755daee7ec4';
const receiptId = '14fd1686-8b5d-421f-a023-9755daee7ec5';
function setup() {
  const voucher = { amount: 25, remainingBalance: 75, paidAt: '2026-12-01T15:00:00Z', scheduleNumbers: [1, 2] };
  const db = {
    appUser: { findFirst: jest.fn(async () => ({ organizationId: 'org' })) },
    credit: { findFirst: jest.fn(async () => ({ id: creditId })) },
    paymentReceipt: {
      findMany: jest.fn(async () => [{ id: receiptId, amount: 25, createdAt: new Date(voucher.paidAt), payments: [{ reversedAt: null, paymentSchedule: { installmentNo: 2 } }, { reversedAt: null, paymentSchedule: { installmentNo: 1 } }] }]),
      count: jest.fn(async () => 21),
      findFirst: jest.fn(async () => ({ voucher, payments: [{ reversedAt: new Date() }] })),
    },
    $transaction: (queries) => Promise.all(queries),
  };
  return { db, voucher, service: new PaymentHistoryService(db) };
}
test('history is paginated, ordered and scoped to the authenticated organization', async () => {
  const { service, db } = setup();
  const result = await service.list(creditId, 'cashier', '2');
  expect(result).toMatchObject({ page: 2, total: 21, pageSize: 20, items: [{ amount: 25, reversed: false, scheduleNumbers: [1, 2] }] });
  expect(db.credit.findFirst).toHaveBeenCalledWith({ where: { id: creditId, organizationId: 'org' }, select: { id: true } });
  expect(db.paymentReceipt.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 20, take: 20, where: { creditId } }));
});
test('reprinting returns original stored values and warns about reversals, without writing', async () => {
  const { service, db, voucher } = setup();
  expect(await service.receipt(creditId, receiptId, 'admin')).toEqual({ voucher, reversed: true });
  expect(db.paymentReceipt.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: receiptId, creditId } }));
});
test('denies inactive or unauthorized users and credits from another organization', async () => {
  const { service, db } = setup();
  db.appUser.findFirst.mockResolvedValueOnce(null);
  await expect(service.list(creditId, 'analyst')).rejects.toThrow('No autorizado');
  db.credit.findFirst.mockResolvedValue(null);
  await expect(service.receipt(creditId, receiptId, 'admin')).rejects.toThrow('Credito no encontrado');
  expect(db.paymentReceipt.findFirst).not.toHaveBeenCalled();
});
test('rejects invalid pages and missing receipts', async () => {
  const { service, db } = setup();
  for (const page of ['0', '-1', '1.5', 'NaN', '100001']) await expect(service.list(creditId, 'admin', page)).rejects.toThrow('Pagina invalida');
  db.paymentReceipt.findFirst.mockResolvedValue(null);
  await expect(service.receipt(creditId, receiptId, 'admin')).rejects.toThrow('Comprobante no encontrado');
});
test('both read-only endpoints require ADMIN or CASHIER and use the session actor', () => {
  const history = { list: jest.fn(), receipt: jest.fn() };
  const controller = new CreditsController({}, {}, {}, history);
  controller.paymentHistory(creditId, '1', { sub: 'cashier' });
  controller.paymentReceipt(creditId, receiptId, { sub: 'cashier' });
  expect(history.list).toHaveBeenCalledWith(creditId, 'cashier', '1');
  expect(history.receipt).toHaveBeenCalledWith(creditId, receiptId, 'cashier');
  expect(Reflect.getMetadata('roles', controller.paymentHistory)).toEqual(['ADMIN', 'CASHIER']);
  expect(Reflect.getMetadata('roles', controller.paymentReceipt)).toEqual(['ADMIN', 'CASHIER']);
});
