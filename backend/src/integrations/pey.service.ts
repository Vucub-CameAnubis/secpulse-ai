import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

export interface CreateCodiQrParams {
  auditId: string;
  amountMxn: number;
  concept: string;
}

export interface CodiQrResult {
  reference: string;
  qrData: string;
  isMock: boolean;
}

@Injectable()
export class PeyService {
  private readonly logger = new Logger(PeyService.name);

  constructor(private readonly configService: ConfigService) {}

  async createCodiQr(params: CreateCodiQrParams): Promise<CodiQrResult> {
    const apiUrl = this.configService.get<string>('PEY_API_URL', 'https://api.pey.mx/codi/qr');
    const apiKey = this.configService.get<string>('PEY_API_KEY', '').trim();
    const mockMode = this.configService.get<string>('PEY_MOCK_MODE', 'true') === 'true';

    const reference = `SP-${params.auditId.slice(0, 8).toUpperCase()}-${randomBytes(3).toString('hex').toUpperCase()}`;

    if (mockMode || !apiKey) {
      this.logger.warn(
        `Generando QR CoDi en modo sandbox/local (PEY_MOCK_MODE=${mockMode}, apiKeyPresent=${Boolean(apiKey)})`,
      );
      const mockPayload = JSON.stringify({
        TYP: '19',
        v: { DEV: 'SECPULSE-SANDBOX', REF: reference },
        ic: {
          IDC: reference,
          SER: 1,
          ENC: params.concept.slice(0, 40),
          AMT: Number(params.amountMxn.toFixed(2)),
          CUR: 'MXN',
        },
        CRY: 'CODI-SANDBOX-DEMO',
      });

      return {
        reference,
        qrData: mockPayload,
        isMock: true,
      };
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
          reference,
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
      const resolvedReference =
        (typeof data.reference === 'string' && data.reference) ||
        (typeof data.folio === 'string' && data.folio) ||
        (typeof data.id === 'string' && data.id) ||
        reference;

      const resolvedQrData =
        (typeof data.qrData === 'string' && data.qrData) ||
        (typeof data.qr_data === 'string' && data.qr_data) ||
        (typeof data.qr === 'string' && data.qr) ||
        (typeof data.payload === 'string' && data.payload) ||
        JSON.stringify(data);

      return {
        reference: resolvedReference,
        qrData: resolvedQrData,
        isMock: false,
      };
    } catch (error) {
      if (error instanceof ServiceUnavailableException) {
        throw error;
      }
      this.logger.error(`Fallo de conexión con Pey API: ${(error as Error).message}`);
      throw new ServiceUnavailableException('Servicio de cobros CoDi temporalmente no disponible.');
    }
  }

  verifyWebhookSignature(rawPayload: string, signatureHeader?: string): boolean {
    const secret = this.configService.get<string>('PEY_WEBHOOK_SECRET', '').trim();
    const mockMode = this.configService.get<string>('PEY_MOCK_MODE', 'true') === 'true';

    // En modo sandbox local sin cabecera de firma permitimos pruebas rápidas por curl/UI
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
