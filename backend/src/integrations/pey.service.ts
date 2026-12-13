import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

export interface CreateCodiQrParams {
  auditId: string;
  amountMxn: number;
  concept: string;
}

export interface CodiQrResult {
  chargeId: string;
  qrPayload: string;
  isMock: boolean;
}

@Injectable()
export class PeyService {
  private readonly logger = new Logger(PeyService.name);

  constructor(private readonly configService: ConfigService) {}

  async createCodiQr(params: CreateCodiQrParams): Promise<CodiQrResult> {
    const apiUrl = this.configService.get<string>('PEY_API_URL', 'https://api.pey.mx/codi/qr');
    const apiKey = this.configService.get<string>('PEY_API_KEY', '').trim();
    const mockMode = this.configService.get<string>('PEY_MOCK_MODE', 'false') === 'true';

    const fallbackChargeId = `chg_${params.auditId.slice(0, 8)}_${randomBytes(4).toString('hex')}`;

    if (mockMode) {
      this.logger.warn('Generando QR CoDi en modo sandbox local (PEY_MOCK_MODE=true).');
      const mockPayload = JSON.stringify({
        TYP: '19',
        v: { DEV: 'SECPULSE-SANDBOX', CHG: fallbackChargeId },
        ic: {
          IDC: fallbackChargeId,
          SER: 1,
          ENC: params.concept.slice(0, 40),
          AMT: Number(params.amountMxn.toFixed(2)),
          CUR: 'MXN',
        },
        CRY: 'CODI-SANDBOX-DEMO',
      });

      return {
        chargeId: fallbackChargeId,
        qrPayload: mockPayload,
        isMock: true,
      };
    }

    if (!apiKey) {
      this.logger.error('PEY_API_KEY no está configurada y PEY_MOCK_MODE está desactivado.');
      throw new ServiceUnavailableException(
        'Falta configurar PEY_API_KEY en el servidor para generar cobros CoDi en Pey.',
      );
    }

    try {
      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'X-API-Key': apiKey,
        },
        body: JSON.stringify({
          amount: Number(params.amountMxn.toFixed(2)),
          currency: 'MXN',
          reference: fallbackChargeId,
          concept: params.concept.slice(0, 40),
          metadata: {
            auditId: params.auditId,
          },
        }),
        signal: AbortSignal.timeout(10_000),
      });

      if (!response.ok) {
        const errorText = await response.text().catch(() => 'Sin detalle');
        this.logger.error(`Error de Pey API (${response.status}): ${errorText}`);
        throw new ServiceUnavailableException('No fue posible generar el código QR CoDi en Pey.');
      }

      const data = (await response.json()) as Record<string, unknown>;
      const resolvedChargeId =
        (typeof data.pey_charge_id === 'string' && data.pey_charge_id) ||
        (typeof data.charge_id === 'string' && data.charge_id) ||
        (typeof data.chargeId === 'string' && data.chargeId) ||
        (typeof data.id === 'string' && data.id) ||
        (typeof data.reference === 'string' && data.reference) ||
        fallbackChargeId;

      const resolvedQrPayload =
        (typeof data.qr_payload === 'string' && data.qr_payload) ||
        (typeof data.qrPayload === 'string' && data.qrPayload) ||
        (typeof data.qr_code === 'string' && data.qr_code) ||
        (typeof data.qrData === 'string' && data.qrData) ||
        (typeof data.qr === 'string' && data.qr) ||
        JSON.stringify(data);

      return {
        chargeId: resolvedChargeId,
        qrPayload: resolvedQrPayload,
        isMock: false,
      };
    } catch (error) {
      if (error instanceof ServiceUnavailableException) {
        throw error;
      }
      this.logger.error(`Fallo de conexión con Pey API (${apiUrl}): ${(error as Error).message}`);
      throw new ServiceUnavailableException('Servicio de cobros CoDi temporalmente no disponible.');
    }
  }

  verifyWebhookSignature(rawPayload: string | Buffer, signatureHeader?: string): boolean {
    const secret = this.configService.get<string>('PEY_WEBHOOK_SECRET', '').trim();
    const mockMode = this.configService.get<string>('PEY_MOCK_MODE', 'false') === 'true';

    if (mockMode && !signatureHeader) {
      return true;
    }

    if (!secret || !signatureHeader) {
      return false;
    }

    const expected = createHmac('sha256', secret).update(rawPayload).digest('hex');
    const provided = signatureHeader.replace(/^sha256=/i, '').trim();

    if (expected.length !== provided.length) {
      return false;
    }

    return timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(provided, 'utf8'));
  }
}
