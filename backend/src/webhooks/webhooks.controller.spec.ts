import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac } from 'crypto';
import { Request } from 'express';
import { Repository } from 'typeorm';
import { AuditsService } from '../audits/audits.service';
import { Audit, AuditStatus } from '../audits/entities/audit.entity';
import { WebhookEvent } from '../audits/entities/webhook-event.entity';
import { PeyService } from '../integrations/pey.service';
import { WebhooksController } from './webhooks.controller';

describe('WebhooksController (HMAC & Idempotencia)', () => {
  const rawSecretBytes = Buffer.from('super-secret-pey-webhook-key-32b');
  const whsecSecret = `whsec_${rawSecretBytes.toString('base64')}`;

  let controller: WebhooksController;
  let webhookRepo: jest.Mocked<Pick<Repository<WebhookEvent>, 'findOne' | 'insert'>>;
  let auditsService: jest.Mocked<
    Pick<AuditsService, 'findByAuditIdOrChargeId' | 'markPaidAndScheduleAnalysis'>
  >;
  let peyService: PeyService;

  const mockAudit: Audit = {
    id: '68913e39-7d0a-4c3d-86a5-b939e35e91ab',
    scanType: 'CODE' as Audit['scanType'],
    targetInput: 'const x = 1;',
    legalConsent: true,
    phoneNumber: '5512345678',
    amountMxn: '0.01',
    peyChargeId: '35db287243',
    qrPayload: '{"TYP":20}',
    status: AuditStatus.PENDING,
    rawHeaders: null,
    reportMarkdown: null,
    createdAt: new Date(),
    paidAt: null,
  };

  beforeEach(() => {
    const configMap: Record<string, string> = {
      PEY_WEBHOOK_SECRET: whsecSecret,
      PEY_MOCK_MODE: 'false',
      PEY_ALLOW_UNSIGNED_WEBHOOK: 'false',
    };
    const configService = {
      get: jest.fn((key: string, defaultValue?: string) => configMap[key] ?? defaultValue),
    } as unknown as ConfigService;

    peyService = new PeyService(configService);
    webhookRepo = {
      findOne: jest.fn(),
      insert: jest.fn(),
    };
    auditsService = {
      findByAuditIdOrChargeId: jest.fn(),
      markPaidAndScheduleAnalysis: jest.fn(),
    };

    controller = new WebhooksController(
      webhookRepo as unknown as Repository<WebhookEvent>,
      auditsService as unknown as AuditsService,
      peyService,
    );
  });

  function buildStandardWebhookRequest(
    payload: Record<string, unknown>,
    options?: { overrideSignature?: string; omitSignature?: boolean },
  ) {
    const rawBodyStr = JSON.stringify(payload);
    const webhookId = 'msg_test_001';
    const webhookTimestamp = '1797209584';
    const validSig =
      'v1,' +
      createHmac('sha256', rawSecretBytes)
        .update(`${webhookId}.${webhookTimestamp}.${rawBodyStr}`)
        .digest('base64');

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'webhook-id': webhookId,
      'webhook-timestamp': webhookTimestamp,
    };
    if (!options?.omitSignature) {
      headers['webhook-signature'] = options?.overrideSignature ?? validSig;
    }

    return {
      headers,
      rawBody: Buffer.from(rawBodyStr, 'utf8'),
    } as unknown as Request & { rawBody: Buffer };
  }

  it('debe rechazar con 401 Unauthorized cuando la firma HMAC es inválida', async () => {
    const payload = {
      transactionId: '01M9S02K8BN1EFXH04B61S8B8M',
      type: 'codi.pn.payment_received',
      metadata: { externalMetadata: { auditId: mockAudit.id } },
    };
    const req = buildStandardWebhookRequest(payload, {
      overrideSignature: 'v1,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
    });

    await expect(controller.handlePeyWebhook(req, payload)).rejects.toThrow(UnauthorizedException);
    expect(webhookRepo.insert).not.toHaveBeenCalled();
    expect(auditsService.markPaidAndScheduleAnalysis).not.toHaveBeenCalled();
  });

  it('debe rechazar con 401 Unauthorized cuando falta la cabecera de firma', async () => {
    const payload = {
      transactionId: '01M9S02K8BN1EFXH04B61S8B8M',
      type: 'codi.pn.payment_received',
      metadata: { externalMetadata: { auditId: mockAudit.id } },
    };
    const req = buildStandardWebhookRequest(payload, { omitSignature: true });

    await expect(controller.handlePeyWebhook(req, payload)).rejects.toThrow(UnauthorizedException);
    expect(auditsService.markPaidAndScheduleAnalysis).not.toHaveBeenCalled();
  });

  it('debe aceptar firma Standard Webhooks válida, cruzar por externalMetadata.auditId y procesar una sola vez', async () => {
    const payload = {
      amount: 0.01,
      apiKeyId: '01APIKEY',
      transactionId: '01M9S02K8BN1EFXH04B61S8B8M',
      type: 'codi.pn.payment_received',
      metadata: { externalMetadata: { auditId: mockAudit.id } },
    };
    const req = buildStandardWebhookRequest(payload);

    webhookRepo.findOne.mockResolvedValueOnce(null);
    auditsService.findByAuditIdOrChargeId.mockResolvedValueOnce({ ...mockAudit });
    webhookRepo.insert.mockResolvedValueOnce({} as never);
    auditsService.markPaidAndScheduleAnalysis.mockResolvedValueOnce(undefined);

    const result = await controller.handlePeyWebhook(req, payload);

    expect(result).toMatchObject({
      received: true,
      idempotent: false,
      eventId: '01M9S02K8BN1EFXH04B61S8B8M',
      auditId: mockAudit.id,
    });
    expect(auditsService.findByAuditIdOrChargeId).toHaveBeenCalledWith(
      mockAudit.id,
      '01M9S02K8BN1EFXH04B61S8B8M',
    );
    expect(auditsService.markPaidAndScheduleAnalysis).toHaveBeenCalledTimes(1);
  });

  it('debe ignorar eventos duplicados por idempotencia sin reprocesar el pago', async () => {
    const payload = {
      transactionId: '01M9S02K8BN1EFXH04B61S8B8M',
      type: 'codi.pn.payment_received',
      metadata: { externalMetadata: { auditId: mockAudit.id } },
    };
    const req = buildStandardWebhookRequest(payload);

    webhookRepo.findOne.mockResolvedValueOnce({
      eventId: '01M9S02K8BN1EFXH04B61S8B8M',
      peyChargeId: mockAudit.peyChargeId,
      eventType: 'codi.pn.payment_received',
      rawPayload: payload,
      processedAt: new Date(),
    });

    const result = await controller.handlePeyWebhook(req, payload);

    expect(result).toEqual({
      received: true,
      idempotent: true,
      eventId: '01M9S02K8BN1EFXH04B61S8B8M',
      peyChargeId: mockAudit.peyChargeId,
    });
    expect(webhookRepo.insert).not.toHaveBeenCalled();
    expect(auditsService.markPaidAndScheduleAnalysis).not.toHaveBeenCalled();
  });

  it('debe manejar colisión concurrente de PK event_id (código 23505) de forma idempotente', async () => {
    const payload = {
      transactionId: '01CONCURRENT_EVENT',
      type: 'codi.qr.payment_received',
      metadata: { externalMetadata: { auditId: mockAudit.id } },
    };
    const req = buildStandardWebhookRequest(payload);

    webhookRepo.findOne.mockResolvedValueOnce(null);
    auditsService.findByAuditIdOrChargeId.mockResolvedValueOnce({ ...mockAudit });
    webhookRepo.insert.mockRejectedValueOnce({ code: '23505' });

    const result = await controller.handlePeyWebhook(req, payload);

    expect(result).toEqual({
      received: true,
      idempotent: true,
      eventId: '01CONCURRENT_EVENT',
    });
    expect(auditsService.markPaidAndScheduleAnalysis).not.toHaveBeenCalled();
  });
});
