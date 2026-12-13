import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiService } from '../integrations/ai.service';
import { PeyService } from '../integrations/pey.service';
import { ScannerService } from '../integrations/scanner.service';
import { AuditsController } from './audits.controller';
import { AuditsService } from './audits.service';
import { Audit } from './entities/audit.entity';
import { WebhookEvent } from './entities/webhook-event.entity';

@Module({
  imports: [TypeOrmModule.forFeature([Audit, WebhookEvent])],
  controllers: [AuditsController],
  providers: [AuditsService, PeyService, ScannerService, AiService],
  exports: [AuditsService, PeyService],
})
export class AuditsModule {}
