import {
  BadRequestException,
  Body,
  Controller,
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
  apiKeyId?: string;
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
  externalMetadata?: { auditId?: string; [key: string]: unknown };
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
    externalMetadata?: { auditId?: string; [key: string]: unknown };
    metadata?: {
      auditId?: string;
      externalMetadata?: { auditId?: string; [key: string]: unknown };
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

function readSingleHeader(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) {
    return value[0]?.trim() || undefined;
  }
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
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
  ) {
    // Log de diagnóstico de cabeceras recibidas (solo nombres, nunca valores secretos)
    const receivedHeaderNames = Object.keys(req.headers);
    this.logger.log(`Webhook Pey recibido. Headers: [${receivedHeaderNames.join(', ')}]`);

    const webhookId =
      readSingleHeader(req.headers['webhook-id']) || readSingleHeader(req.headers['svix-id']);
    const webhookTimestamp =
      readSingleHeader(req.headers['webhook-timestamp']) ||
      readSingleHeader(req.headers['svix-timestamp']);

    const signature =
      readSingleHeader(req.headers['webhook-signature']) ||
      readSingleHeader(req.headers['svix-signature']) ||
      readSingleHeader(req.headers['x-pey-signature']) ||
      readSingleHeader(req.headers['x-signature']) ||
      readSingleHeader(req.headers['pey-signature']) ||
      readSingleHeader(req.headers['signature']);

    const serializedBody = JSON.stringify(payload ?? {});
    const rawBody = req.rawBody ?? serializedBody;

    const sigCheck = this.peyService.verifyWebhookSignature(rawBody, signature, serializedBody, {
      webhookId,
      webhookTimestamp,
    });
    const hasApiKeyId = typeof payload?.apiKeyId === 'string' && payload.apiKeyId.trim().length > 0;

    if (!sigCheck.valid) {
      if (sigCheck.allowBypass) {
        this.logger.warn(
          `Webhook Pey aceptado en modo tolerante (PEY_ALLOW_UNSIGNED_WEBHOOK=true). Motivo: ${sigCheck.reason}, hasSignatureHeader=${Boolean(signature)}, hasApiKeyId=${hasApiKeyId}.`,
        );
      } else {
        this.logger.warn(
          `Webhook Pey rechazado (401). Motivo: ${sigCheck.reason}, hasSignatureHeader=${Boolean(signature)}, hasApiKeyId=${hasApiKeyId}, headers=[${receivedHeaderNames.join(', ')}].`,
        );
        throw new UnauthorizedException('Firma de webhook inválida.');
      }
    }

    const nestedData =
      payload?.data && typeof payload.data === 'object' ? payload.data : undefined;

    const eventType =
      payload?.type || payload?.eventType || payload?.event_type || 'payment.completed';

    const peyChargeId =
      payload?.chargeId ||
      payload?.peyChargeId ||
      payload?.pey_charge_id ||
      nestedData?.id ||
      nestedData?.charge_id ||
      nestedData?.chargeId ||
      nestedData?.pey_charge_id ||
      payload?.transactionId ||
      nestedData?.transactionId ||
      payload?.reference ||
      nestedData?.reference;

    const auditId =
      (typeof payload?.metadata?.externalMetadata?.auditId === 'string' &&
        payload.metadata.externalMetadata.auditId) ||
      (typeof payload?.externalMetadata?.auditId === 'string' &&
        payload.externalMetadata.auditId) ||
      (typeof payload?.metadata?.auditId === 'string' && payload.metadata.auditId) ||
      (typeof payload?.auditId === 'string' && payload.auditId) ||
      (typeof nestedData?.metadata?.externalMetadata?.auditId === 'string' &&
        nestedData.metadata.externalMetadata.auditId) ||
      (typeof nestedData?.externalMetadata?.auditId === 'string' &&
        nestedData.externalMetadata.auditId) ||
      (typeof nestedData?.metadata?.auditId === 'string' && nestedData.metadata.auditId) ||
      (typeof nestedData?.auditId === 'string' && nestedData.auditId) ||
      undefined;

    const eventId =
      payload?.transactionId ||
      payload?.id ||
      payload?.event_id ||
      payload?.eventId ||
      (peyChargeId ? `pey_${peyChargeId}_${eventType}` : undefined);

    if (!eventId) {
      throw new BadRequestException('El webhook debe incluir transactionId, id o event_id.');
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

    // 2. Buscar la auditoría primero por id (externalMetadata.auditId) y como respaldo por peyChargeId
    const audit = await this.auditsService.findByAuditIdOrChargeId(auditId, peyChargeId);

    // 3. Registrar el evento con insert atómico (PK event_id) antes de disparar el procesamiento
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
        `Webhook ${eventId} (${eventType}) recibido sin auditoría asociada (auditId=${auditId}, peyChargeId=${peyChargeId}).`,
      );
      return {
        received: true,
        idempotent: false,
        eventId,
        matched: false,
      };
    }

    const rawStatus = payload?.status ?? nestedData?.status;
    const normalizedStatus = rawStatus ? String(rawStatus).toUpperCase() : '';
    const lowerEvent = eventType.toLowerCase();

    const isPaidEvent =
      lowerEvent.includes('payment_received') ||
      lowerEvent.includes('completed') ||
      lowerEvent.includes('paid') ||
      normalizedStatus === 'PAID' ||
      normalizedStatus === 'COMPLETED' ||
      normalizedStatus === 'APPROVED' ||
      Boolean(payload?.datePaid);

    if (isPaidEvent) {
      this.logger.log(
        `Pago confirmado por Pey (${eventType}, eventId=${eventId}) -> iniciando análisis para auditoría ${audit.id}.`,
      );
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
