import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditsModule } from '../audits/audits.module';
import { WebhookEvent } from '../audits/entities/webhook-event.entity';
import { WebhooksController } from './webhooks.controller';

@Module({
  imports: [TypeOrmModule.forFeature([WebhookEvent]), AuditsModule],
  controllers: [WebhooksController],
})
export class WebhooksModule {}
