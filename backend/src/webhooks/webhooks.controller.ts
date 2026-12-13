import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuditsService } from '../audits/audits.service';
import { WebhookEvent } from '../audits/entities/webhook-event.entity';
import { PeyService } from '../integrations/pey.service';

interface PeyWebhookPayload {
  eventId?: string;
  event_id?: string;
  id?: string;
  eventType?: string;
  event_type?: string;
  reference?: string;
  pey_reference?: string;
  folio?: string;
  auditId?: string;
  status?: string;
  [key: string]: unknown;
}

@Controller('webhooks')
export class WebhooksController {
  private readonly logger = new Logger(WebhooksController.name);

  constructor(
    @InjectRepository(WebhookEvent)
    private readonly webhookEventRepository: Repository<WebhookEvent>,
    private readonly auditsService: AuditsService,
    private readonly peyService: PeyService,
  ) {}

  @Post('pey')
  @HttpCode(HttpStatus.OK)
  async handlePeyWebhook(
    @Body() payload: PeyWebhookPayload,
    @Headers('x-pey-signature') signature?: string,
  ) {
    const rawBody = JSON.stringify(payload ?? {});
    if (!this.peyService.verifyWebhookSignature(rawBody, signature)) {
      throw new UnauthorizedException('Firma de webhook inválida.');
    }

    const reference = payload.reference || payload.pey_reference || payload.folio;
    const auditId = typeof payload.auditId === 'string' ? payload.auditId : undefined;
    const eventType = payload.eventType || payload.event_type || 'payment.completed';
    const eventId =
      payload.eventId ||
      payload.event_id ||
      payload.id ||
      (reference ? `pey_${reference}_${eventType}` : undefined);

    if (!eventId) {
      throw new BadRequestException('El webhook debe incluir eventId o reference.');
    }

    // Verificación previa de idempotencia
    const existingEvent = await this.webhookEventRepository.findOne({
      where: { eventId },
    });

    if (existingEvent) {
      this.logger.log(`Webhook duplicado ignorado por idempotencia: ${eventId}`);
      return {
        received: true,
        idempotent: true,
        eventId,
        auditId: existingEvent.auditId,
      };
    }

    const audit = await this.auditsService.findByReferenceOrId(reference, auditId);

    const newEvent = this.webhookEventRepository.create({
      eventId,
      provider: 'pey',
      eventType,
      auditId: audit?.id ?? null,
      payload: payload as Record<string, unknown>,
      processed: false,
    });

    try {
      await this.webhookEventRepository.save(newEvent);
    } catch (error) {
      // Manejo de condición de carrera (PostgreSQL unique_violation 23505)
      if ((error as { code?: string })?.code === '23505') {
        this.logger.log(`Webhook concurrente duplicado detectado por restricción UNIQUE: ${eventId}`);
        return {
          received: true,
          idempotent: true,
          eventId,
        };
      }
      throw error;
    }

    if (!audit) {
      this.logger.warn(`Webhook ${eventId} recibido sin auditoría asociada (reference=${reference}).`);
      return {
        received: true,
        idempotent: false,
        eventId,
        matched: false,
      };
    }

    const normalizedStatus = String(payload.status ?? 'PAID').toUpperCase();
    const isPaidEvent =
      normalizedStatus === 'PAID' ||
      normalizedStatus === 'COMPLETED' ||
      normalizedStatus === 'APPROVED' ||
      eventType.toLowerCase().includes('completed') ||
      eventType.toLowerCase().includes('paid');

    if (isPaidEvent) {
      await this.auditsService.markPaidAndScheduleAnalysis(audit);
      newEvent.processed = true;
      await this.webhookEventRepository.save(newEvent);
    }

    return {
      received: true,
      idempotent: false,
      eventId,
      auditId: audit.id,
      status: audit.status,
    };
  }
}
