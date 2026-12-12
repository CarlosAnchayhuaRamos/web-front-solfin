// Deployment runbook (from server/, take a DB backup and stop the API first):
// 1. npx prisma db execute --schema prisma/schema.prisma --file prisma/operations/20261212-penalty-waivers.sql
// 2. npx prisma generate && npm run build
// 3. Set PENALTY_BUSINESS_DAYS_FROM=YYYY-MM-DD to today's Lima date here and permanently in Render.
// 4. node prisma/operations/activate-business-calendar.cjs
// 5. Deploy API and frontend. Never remove/change the cutoff on later deployments.
// No cash/payment records or historic receipts are modified. Paid/canceled schedules remain untouched.
require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const { businessCalendarCutoff, collectionDueDate } = require('../../dist/credits/business-calendar');
const { penaltyDays, readPenaltyTerms } = require('../../dist/credits/credits.lib');
const prisma = new PrismaClient();
(async () => {
  const cutoff = businessCalendarCutoff();
  if (!cutoff) throw new Error('Configure PENALTY_BUSINESS_DAYS_FROM antes de activar');
  const limaToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  if (cutoff.toISOString().slice(0, 10) !== limaToday) throw new Error('La primera activacion debe ejecutarse en la fecha de corte');
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('LOCK TABLE credits, payment_schedules IN SHARE ROW EXCLUSIVE MODE');
    const prior = await tx.auditLog.findFirst({ where: { action: 'ACTIVATE_BUSINESS_CALENDAR' } });
    if (prior) {
      if (prior.after.cutoff !== cutoff.toISOString()) throw new Error('El calendario ya fue activado con otra fecha');
      return;
    }
    const schedules = await tx.paymentSchedule.findMany({ where: { dueDate: { gte: cutoff }, status: { in: ['PENDIENTE', 'PARCIAL', 'VENCIDO'] }, credit: { status: { in: ['APROBADO', 'ACTIVO', 'VENCIDO'] } } } });
    let changed = 0;
    for (const schedule of schedules) {
      const dueDate = collectionDueDate(schedule.dueDate);
      if (dueDate.getTime() === schedule.dueDate.getTime()) continue;
      await tx.paymentSchedule.update({ where: { id: schedule.id }, data: { dueDate } });
      const credit = await tx.credit.findUniqueOrThrow({ where: { id: schedule.creditId } });
      await tx.auditLog.create({ data: { organizationId: credit.organizationId, entity: 'PaymentSchedule', entityId: schedule.id,
        action: 'SHIFT_COLLECTION_DUE_DATE', before: { dueDate: schedule.dueDate.toISOString() }, after: { dueDate: dueDate.toISOString(), cutoff: cutoff.toISOString() } } });
      if (schedule.installmentNo === 1) await tx.credit.update({ where: { id: schedule.creditId }, data: { firstDueDate: dueDate } });
      if (credit.status === 'APROBADO') await tx.credit.update({ where: { id: credit.id }, data: { generatedDocuments: {}, documentDate: null } });
      changed += 1;
    }
    // A collection earlier on a closed activation day may have used the old day counter.
    // Retain its amounts but align its checkpoint so future days are neither skipped nor repeated.
    const overdue = await tx.paymentSchedule.findMany({ where: { dueDate: { lt: cutoff }, status: { in: ['PENDIENTE', 'PARCIAL', 'VENCIDO'] }, credit: { status: { in: ['ACTIVO', 'VENCIDO'] } } }, include: { credit: true } });
    for (const schedule of overdue) {
      const days = penaltyDays(schedule.dueDate, readPenaltyTerms(schedule.credit.penaltyTerms).graceDays, cutoff);
      if (schedule.penaltyAccruedDays <= days) continue;
      await tx.paymentSchedule.update({ where: { id: schedule.id }, data: { penaltyAccruedDays: days } });
      await tx.auditLog.create({ data: { organizationId: schedule.credit.organizationId, entity: 'PaymentSchedule', entityId: schedule.id,
        action: 'ALIGN_PENALTY_CALENDAR', before: { penaltyAccruedDays: schedule.penaltyAccruedDays }, after: { penaltyAccruedDays: days } } });
    }
    const organization = await tx.organization.findFirstOrThrow();
    await tx.auditLog.create({ data: { organizationId: organization.id, entity: 'Calendar', entityId: 'collection-calendar', action: 'ACTIVATE_BUSINESS_CALENDAR', after: { cutoff: cutoff.toISOString(), changed } } });
    console.log(JSON.stringify({ cutoff: cutoff.toISOString(), changed }));
  }, { timeout: 120000 });
})().catch((error) => { console.error(error.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
