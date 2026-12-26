import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class PaymentHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  private async authorize(creditId: string, userId: string) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(creditId)) throw new BadRequestException('Credito invalido');
    const user = await this.prisma.appUser.findFirst({ where: { id: userId, isActive: true, role: { in: ['ADMIN', 'CASHIER'] } } });
    if (!user) throw new ForbiddenException('No autorizado');
    const credit = await this.prisma.credit.findFirst({ where: { id: creditId, organizationId: user.organizationId }, select: { id: true } });
    if (!credit) throw new NotFoundException('Credito no encontrado');
  }

  async list(creditId: string, userId: string, pageValue = '1') {
    await this.authorize(creditId, userId);
    const page = Number(pageValue);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) throw new BadRequestException('Pagina invalida');
    const where = { creditId };
    const [receipts, total] = await this.prisma.$transaction([
      this.prisma.paymentReceipt.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * 20, take: 20,
        select: { id: true, amount: true, createdAt: true, payments: { select: { reversedAt: true, paymentSchedule: { select: { installmentNo: true } } } } } }),
      this.prisma.paymentReceipt.count({ where }),
    ]);
    return { page, pageSize: 20, total, items: receipts.map((receipt) => ({
      id: receipt.id, amount: Number(receipt.amount), paidAt: receipt.createdAt.toISOString(),
      reversed: receipt.payments.some((payment) => payment.reversedAt !== null),
      scheduleNumbers: [...new Set(receipt.payments.flatMap((payment) => payment.paymentSchedule ? [payment.paymentSchedule.installmentNo] : []))].sort((a, b) => a - b),
    })) };
  }

  async receipt(creditId: string, receiptId: string, userId: string) {
    await this.authorize(creditId, userId);
    if (!/^[0-9a-f-]{36}$/i.test(receiptId)) throw new BadRequestException('Comprobante invalido');
    const receipt = await this.prisma.paymentReceipt.findFirst({ where: { id: receiptId, creditId }, select: { voucher: true, payments: { select: { reversedAt: true } } } });
    if (!receipt) throw new NotFoundException('Comprobante no encontrado');
    return { voucher: receipt.voucher, reversed: receipt.payments.some((payment) => payment.reversedAt !== null) };
  }
}
