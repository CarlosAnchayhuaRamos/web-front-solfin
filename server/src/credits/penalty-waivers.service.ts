import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { CreditStatus, PaymentStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { accruedPenalty, limaDate, penaltyDays, readPenaltyTerms } from './credits.lib';
import type { PenaltyWaiverResult, WaivePenaltyInput } from './credits.types';
import { configureBusinessCalendar } from './business-calendar';

const round = (value: number) => Math.round(value * 100) / 100;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Injectable()
export class PenaltyWaiversService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    const activation = await this.prisma.auditLog.findFirst({ where: { action: 'ACTIVATE_BUSINESS_CALENDAR', entityId: 'collection-calendar' } });
    if (!activation) { configureBusinessCalendar(null); return; }
    const stored = activation?.after as { cutoff?: string } | null;
    if (typeof stored?.cutoff !== 'string' || !/^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/.test(stored.cutoff)) {
      throw new Error('El registro de activacion del calendario requiere revision');
    }
    configureBusinessCalendar(stored.cutoff.slice(0, 10));
  }

  async waive(creditId: string, input: WaivePenaltyInput, userId: string) {
    if (!input || !uuid.test(input.requestId ?? '') || !uuid.test(creditId)) throw new BadRequestException('Identificador invalido');
    if (typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 500) throw new BadRequestException('Indique el motivo, hasta 500 caracteres');
    if (!['FULL', 'PARTIAL'].includes(input.mode)) throw new BadRequestException('Seleccione condonacion total o parcial');
    if (input.mode === 'PARTIAL' && (typeof input.amount !== 'number' || !Number.isFinite(input.amount) || input.amount <= 0 || round(input.amount) !== input.amount)) {
      throw new BadRequestException('Indique un monto positivo con hasta dos decimales');
    }
    if (input.mode === 'FULL' && input.amount !== undefined) throw new BadRequestException('La condonacion total no recibe monto');
    const admin = await this.prisma.appUser.findFirst({ where: { id: userId, isActive: true, role: 'ADMIN' } });
    if (!admin) throw new ForbiddenException('Solo el administrador puede condonar mora');

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM credits WHERE id = ${creditId}::uuid FOR UPDATE`;
      const credit = await tx.credit.findFirst({ where: { id: creditId, organizationId: admin.organizationId }, include: { schedules: { orderBy: { installmentNo: 'asc' } } } });
      if (!credit) throw new NotFoundException('Credito no encontrado');
      const previous = await tx.auditLog.findUnique({ where: { id: input.requestId } });
      if (previous) {
        const saved = previous.after as unknown as { input: WaivePenaltyInput; result: PenaltyWaiverResult };
        if (previous.action !== 'WAIVE_PENALTY' || previous.entityId !== creditId || previous.actorId !== userId
          || saved.input.mode !== input.mode || saved.input.amount !== input.amount || saved.input.reason !== input.reason.trim()) {
          throw new ConflictException('Identificador usado para otra operacion');
        }
        return { clientId: credit.clientId, waiver: saved.result };
      }
      if (!credit.disbursedAt || !([CreditStatus.ACTIVO, CreditStatus.VENCIDO] as CreditStatus[]).includes(credit.status)) throw new BadRequestException('El credito no permite condonar mora');
      const today = limaDate();
      const now = new Date();
      const terms = readPenaltyTerms(credit.penaltyTerms);
      const pending = credit.schedules.filter((s) => s.status !== PaymentStatus.PAGADO && s.status !== PaymentStatus.CANCELADO)
        .map((schedule) => {
          const penalty = accruedPenalty(schedule, terms, today);
          return { schedule, penalty, available: round(Math.max(0, penalty - Number(schedule.penaltyPaid))) };
        });
      const total = round(pending.reduce((sum, s) => sum + s.available, 0));
      const amount = input.mode === 'FULL' ? total : input.amount!;
      if (amount <= 0) throw new BadRequestException('No hay mora pendiente para condonar');
      if (amount > total) throw new BadRequestException(`El monto supera la mora pendiente de S/ ${total.toFixed(2)}`);
      let remaining = amount;
      const details = [];
      for (const { schedule, penalty, available } of pending) {
        if (remaining <= 0) break;
        if (available <= 0) continue;
        const waived = round(Math.min(remaining, available));
        const newPenalty = round(penalty - waived);
        const settled = round(Number(schedule.totalDue) + newPenalty - Number(schedule.paidAmount)) <= 0;
        await tx.paymentSchedule.update({ where: { id: schedule.id }, data: {
          penalty: newPenalty,
          penaltyWaived: round(Number(schedule.penaltyWaived) + waived),
          penaltyAccruedDays: Math.max(schedule.penaltyAccruedDays, penaltyDays(schedule.dueDate, terms.graceDays, today)),
          status: settled ? PaymentStatus.PAGADO : schedule.status,
          // Settlement by forgiveness is not a cash payment date.
          paidAt: settled ? schedule.paidAt : null,
        } });
        details.push({ scheduleId: schedule.id, installmentNo: schedule.installmentNo, amount: waived,
          penaltyBefore: penalty, penaltyAfter: newPenalty, penaltyPaid: Number(schedule.penaltyPaid),
          waivedBefore: Number(schedule.penaltyWaived), waivedAfter: round(Number(schedule.penaltyWaived) + waived) });
        remaining = round(remaining - waived);
      }
      const unpaid = await tx.paymentSchedule.count({ where: { creditId, status: { notIn: [PaymentStatus.PAGADO, PaymentStatus.CANCELADO] } } });
      if (unpaid === 0) {
        await tx.credit.update({ where: { id: creditId }, data: { status: CreditStatus.PAGADO, closedAt: now } });
        await tx.creditStatusHistory.create({ data: { creditId, changedById: userId, fromStatus: credit.status, toStatus: CreditStatus.PAGADO, notes: 'Saldo cancelado por condonacion de mora' } });
      }
      const result: PenaltyWaiverResult = { id: input.requestId, amount, remainingPenalty: round(total - amount), createdAt: now.toISOString() };
      await tx.auditLog.create({ data: { id: input.requestId, organizationId: admin.organizationId, actorId: userId,
        entity: 'Credit', entityId: creditId, action: 'WAIVE_PENALTY', before: { pendingPenalty: total },
        after: { input: { ...input, reason: input.reason.trim() }, administratorName: admin.fullName, result: { ...result }, details },
      } });
      return { clientId: credit.clientId, waiver: result };
    }, { timeout: 20000 });
  }
}
