import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

export interface CreateCodiChargeParams {
  auditId: string;
  amountMxn: number;
  concept: string;
  phoneNumber?: string;
}

export interface CodiChargeResult {
  chargeId: string;
  qrPayload: string;
  isMock: boolean;
  mode: 'QR' | 'PUSH';
}

@Injectable()
export class PeyService {
  private readonly logger = new Logger(PeyService.name);

  constructor(private readonly configService: ConfigService) {}

  async createCodiCharge(params: CreateCodiChargeParams): Promise<CodiChargeResult> {
    const qrApiUrl = this.configService.get<string>('PEY_API_URL', 'https://api.pey.mx/codi/qr');
    const explicitPushUrl = this.configService.get<string>('PEY_PUSH_API_URL', '').trim();
    const pushApiUrl = explicitPushUrl || this.derivePushUrl(qrApiUrl);
    const apiKey = this.configService.get<string>('PEY_API_KEY', '').trim();
    const mockMode = this.configService.get<string>('PEY_MOCK_MODE', 'false') === 'true';

    const isPush = Boolean(params.phoneNumber);
    const targetUrl = isPush ? pushApiUrl : qrApiUrl;
    const fallbackChargeId = `chg_${params.auditId.slice(0, 8)}_${randomBytes(4).toString('hex')}`;
    const numRef = String(Math.floor(100000 + Math.random() * 900000));

    if (mockMode) {
      this.logger.warn(
        `Generando cobro CoDi (${isPush ? 'PUSH' : 'QR'}) en modo sandbox local (PEY_MOCK_MODE=true).`,
      );
      const mockPayload = JSON.stringify({
        TYP: isPush ? '19' : '20',
        v: {
          DEV: 'SECPULSE-SANDBOX',
          CHG: fallbackChargeId,
          ...(isPush ? { TEL: params.phoneNumber } : {}),
        },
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
        mode: isPush ? 'PUSH' : 'QR',
      };
    }

    if (!apiKey) {
      this.logger.error('PEY_API_KEY no está configurada y PEY_MOCK_MODE está desactivado.');
      throw new ServiceUnavailableException(
        'Falta configurar PEY_API_KEY en el servidor para generar cobros CoDi en Pey.',
      );
    }

    const requestBody: Record<string, unknown> = isPush
      ? {
          amount: Number(params.amountMxn.toFixed(2)),
          currency: 'MXN',
          concept: params.concept.slice(0, 40),
          phone_number: params.phoneNumber,
          phoneNumber: params.phoneNumber,
          phone: params.phoneNumber,
          reference: fallbackChargeId,
          numRef,
          expiration: 600,
          metadata: {
            auditId: params.auditId,
          },
        }
      : {
          amount: Number(params.amountMxn.toFixed(2)),
          currency: 'MXN',
          reference: fallbackChargeId,
          concept: params.concept.slice(0, 40),
          metadata: {
            auditId: params.auditId,
          },
        };

    try {
      const response = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'X-API-Key': apiKey,
        },
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(10_000),
      });

      if (!response.ok) {
        const errorText = await response.text().catch(() => 'Sin detalle');
        this.logger.error(`Error de Pey API (${targetUrl}, HTTP ${response.status}): ${errorText}`);
        throw new ServiceUnavailableException(
          isPush
            ? 'No fue posible enviar la notificación push CoDi en Pey. Verifica que el celular tenga CoDi activo o intenta solo con QR.'
            : 'No fue posible generar el código QR CoDi en Pey.',
        );
      }

      const data = (await response.json()) as Record<string, unknown>;
      const resolvedChargeId =
        (typeof data.id === 'string' && data.id) ||
        (typeof data.transactionId === 'string' && data.transactionId) ||
        (typeof data.pey_charge_id === 'string' && data.pey_charge_id) ||
        (typeof data.charge_id === 'string' && data.charge_id) ||
        (typeof data.chargeId === 'string' && data.chargeId) ||
        (typeof data.reference === 'string' && data.reference) ||
        fallbackChargeId;

      const resolvedQrPayload =
        (typeof data.qrString === 'string' && data.qrString) ||
        (typeof data.payment_url === 'string' && data.payment_url) ||
        (typeof data.paymentUrl === 'string' && data.paymentUrl) ||
        (typeof data.url === 'string' && data.url) ||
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
        mode: isPush ? 'PUSH' : 'QR',
      };
    } catch (error) {
      if (error instanceof ServiceUnavailableException) {
        throw error;
      }
      this.logger.error(`Fallo de conexión con Pey API (${targetUrl}): ${(error as Error).message}`);
      throw new ServiceUnavailableException('Servicio de cobros CoDi temporalmente no disponible.');
    }
  }

  /** Alias de compatibilidad hacia atrás */
  async createCodiQr(params: CreateCodiChargeParams): Promise<CodiChargeResult> {
    return this.createCodiCharge(params);
  }

  verifyWebhookSignature(
    rawPayload: string | Buffer,
    signatureHeader?: string,
    fallbackSerializedPayload?: string,
  ): { valid: boolean; reason?: string; allowBypass?: boolean } {
    const secret = this.configService.get<string>('PEY_WEBHOOK_SECRET', '').trim();
    const mockMode = this.configService.get<string>('PEY_MOCK_MODE', 'false') === 'true';
    const allowUnsigned =
      this.configService.get<string>('PEY_ALLOW_UNSIGNED_WEBHOOK', 'false') === 'true';

    if (mockMode && !signatureHeader) {
      return { valid: true };
    }

    if (!signatureHeader) {
      return {
        valid: false,
        reason: 'missing_signature_header',
        allowBypass: allowUnsigned,
      };
    }

    if (!secret) {
      return {
        valid: false,
        reason: 'missing_webhook_secret',
        allowBypass: allowUnsigned,
      };
    }

    const candidates: Array<string | Buffer> = [rawPayload];
    if (fallbackSerializedPayload) {
      const rawAsString = Buffer.isBuffer(rawPayload) ? rawPayload.toString('utf8') : rawPayload;
      if (fallbackSerializedPayload !== rawAsString) {
        candidates.push(fallbackSerializedPayload);
      }
    }

    const trimmedHeader = signatureHeader.trim();
    let timestamp: string | undefined;
    const providedHashes: string[] = [];

    // Soporta formato con timestamp: "t=<ts>,v1=<hash>" (y múltiples v1 si existieran)
    if (trimmedHeader.includes('v1=')) {
      for (const part of trimmedHeader.split(',')) {
        const [k, ...rest] = part.trim().split('=');
        const val = rest.join('=').trim();
        if (k === 't' && val) timestamp = val;
        if (k === 'v1' && val) providedHashes.push(val.toLowerCase());
      }
    } else {
      // Soporta hash hexadecimal plano o con prefijo "sha256=<hash>"
      providedHashes.push(trimmedHeader.replace(/^sha256=/i, '').trim().toLowerCase());
    }

    for (const candidate of candidates) {
      const expectedPlain = createHmac('sha256', secret).update(candidate).digest('hex').toLowerCase();
      for (const provided of providedHashes) {
        if (this.safeHexCompare(expectedPlain, provided)) {
          return { valid: true };
        }
      }

      if (timestamp) {
        const bodyText = Buffer.isBuffer(candidate) ? candidate.toString('utf8') : candidate;
        const expectedWithTs = createHmac('sha256', secret)
          .update(`${timestamp}.${bodyText}`)
          .digest('hex')
          .toLowerCase();
        for (const provided of providedHashes) {
          if (this.safeHexCompare(expectedWithTs, provided)) {
            return { valid: true };
          }
        }
      }
    }

    return {
      valid: false,
      reason: 'signature_mismatch',
      allowBypass: allowUnsigned,
    };
  }

  private safeHexCompare(expected: string, provided: string): boolean {
    if (!expected || !provided || expected.length !== provided.length) {
      return false;
    }
    return timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(provided, 'utf8'));
  }

  private derivePushUrl(qrApiUrl: string): string {
    try {
      const parsed = new URL(qrApiUrl);
      // Documentación oficial de Pey: POST https://api.pey.mx/codi/pn (Push Notification)
      parsed.pathname = parsed.pathname.replace(/\/codi\/qr\/?$/i, '/codi/pn');
      if (!parsed.pathname.endsWith('/codi/pn')) {
        parsed.pathname = '/codi/pn';
      }
      return parsed.toString();
    } catch {
      return 'https://api.pey.mx/codi/pn';
    }
  }
}
