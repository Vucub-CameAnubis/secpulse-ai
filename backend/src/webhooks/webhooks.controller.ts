import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  RawBodyRequest,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Request } from 'express';
import { Repository } from 'typeorm';
import { AuditsService } from '../audits/audits.service';
import { WebhookEvent } from '../audits/entities/webhook-event.entity';
import { PeyService } from '../integrations/pey.service';

interface PeyWebhookPayload {
  eventId?: string;
  event_id?: string;
  id?: string;
  transactionId?: string;
  type?: string;
  eventType?: string;
  event_type?: string;
  peyChargeId?: string;
  pey_charge_id?: string;
  chargeId?: string;
  reference?: string;
  auditId?: string;
  status?: string;
  datePaid?: number | string;
  metadata?: {
    auditId?: string;
    externalMetadata?: { auditId?: string; [key: string]: unknown };
    [key: string]: unknown;
  };
  data?: {
    id?: string;
    transactionId?: string;
    pey_charge_id?: string;
    charge_id?: string;
    chargeId?: string;
    reference?: string;
    status?: string;
    auditId?: string;
    metadata?: {
      auditId?: string;
      externalMetadata?: { auditId?: string; [key: string]: unknown };
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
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
    @Req() req: RawBodyRequest<Request>,
    @Body() payload: PeyWebhookPayload,
    @Headers('x-pey-signature') signature?: string,
  ) {
    const rawBody = req.rawBody ?? JSON.stringify(payload ?? {});
    if (!this.peyService.verifyWebhookSignature(rawBody, signature)) {
      throw new UnauthorizedException('Firma de webhook inválida.');
    }

    const nestedData =
      payload.data && typeof payload.data === 'object' ? payload.data : undefined;

    const peyChargeId =
      payload.peyChargeId ||
      payload.pey_charge_id ||
      payload.chargeId ||
      payload.transactionId ||
      payload.reference ||
      nestedData?.pey_charge_id ||
      nestedData?.charge_id ||
      nestedData?.chargeId ||
      nestedData?.transactionId ||
      nestedData?.id ||
      nestedData?.reference;

    const auditId =
      (typeof payload.auditId === 'string' && payload.auditId) ||
      (typeof payload.metadata?.auditId === 'string' && payload.metadata.auditId) ||
      (typeof payload.metadata?.externalMetadata?.auditId === 'string' &&
        payload.metadata.externalMetadata.auditId) ||
      (typeof nestedData?.auditId === 'string' && nestedData.auditId) ||
      (typeof nestedData?.metadata?.auditId === 'string' && nestedData.metadata.auditId) ||
      (typeof nestedData?.metadata?.externalMetadata?.auditId === 'string' &&
        nestedData.metadata.externalMetadata.auditId) ||
      undefined;

    const eventType =
      payload.type || payload.eventType || payload.event_type || 'payment.completed';
    const eventId =
      payload.eventId ||
      payload.event_id ||
      payload.id ||
      (peyChargeId ? `pey_${peyChargeId}_${eventType}` : undefined);

    if (!eventId) {
      throw new BadRequestException('El webhook debe incluir eventId o peyChargeId.');
    }

    // 1. Verificar idempotencia en webhook_events ANTES de procesar el pago
    const existingEvent = await this.webhookEventRepository.findOne({
      where: { eventId },
    });

    if (existingEvent) {
      this.logger.log(`Webhook duplicado ignorado por idempotencia: ${eventId}`);
      return {
        received: true,
        idempotent: true,
        eventId,
        peyChargeId: existingEvent.peyChargeId,
      };
    }

    const audit = await this.auditsService.findByChargeIdOrAuditId(peyChargeId, auditId);

    // 2. Registrar el evento con insert atómico (PK event_id) antes de disparar el procesamiento
    try {
      await this.webhookEventRepository.insert({
        eventId,
        peyChargeId: audit?.peyChargeId ?? peyChargeId ?? null,
        eventType,
        rawPayload: payload as Record<string, any>,
      });
    } catch (error) {
      if ((error as { code?: string })?.code === '23505') {
        this.logger.log(`Webhook concurrente duplicado detectado por PK event_id: ${eventId}`);
        return {
          received: true,
          idempotent: true,
          eventId,
        };
      }
      throw error;
    }

    if (!audit) {
      this.logger.warn(
        `Webhook ${eventId} recibido sin auditoría asociada (peyChargeId=${peyChargeId}).`,
      );
      return {
        received: true,
        idempotent: false,
        eventId,
        matched: false,
      };
    }

    const rawStatus = payload.status ?? nestedData?.status;
    const normalizedStatus = rawStatus ? String(rawStatus).toUpperCase() : '';
    const lowerEvent = eventType.toLowerCase();

    // Acepta eventos de QR (codi.qr.payment_received), Push (codi.pn.payment_received / codi.push.payment_received)
    // o cualquier evento con status PAID / COMPLETED / APPROVED o datePaid presente.
    const isPaidEvent =
      normalizedStatus === 'PAID' ||
      normalizedStatus === 'COMPLETED' ||
      normalizedStatus === 'APPROVED' ||
      lowerEvent === 'codi.qr.payment_received' ||
      lowerEvent === 'codi.pn.payment_received' ||
      lowerEvent === 'codi.push.payment_received' ||
      lowerEvent.includes('payment_received') ||
      lowerEvent.includes('completed') ||
      lowerEvent.includes('paid') ||
      Boolean(payload.datePaid);

    if (isPaidEvent) {
      await this.auditsService.markPaidAndScheduleAnalysis(audit);
    }

    return {
      received: true,
      idempotent: false,
      eventId,
      peyChargeId: audit.peyChargeId,
      auditId: audit.id,
      status: audit.status,
    };
  }
}
