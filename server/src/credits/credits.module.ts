import { Module } from '@nestjs/common';
import { CreditsController } from './credits.controller';
import { CreditsService } from './credits.service';
import { CreditReversalsService } from './credit-reversals.service';
import { PenaltyWaiversService } from './penalty-waivers.service';
import { PaymentHistoryService } from './payment-history.service';

@Module({
  controllers: [CreditsController],
  providers: [CreditsService, CreditReversalsService, PenaltyWaiversService, PaymentHistoryService],
})
export class CreditsModule {}
