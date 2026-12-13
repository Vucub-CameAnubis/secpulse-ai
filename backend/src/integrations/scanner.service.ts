import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { lookup } from 'dns/promises';
import { isIP } from 'net';
import { ScanFindings } from '../audits/entities/audit.entity';

const RECOMMENDED_SECURITY_HEADERS = [
  'strict-transport-security',
  'content-security-policy',
  'x-frame-options',
  'x-content-type-options',
  'referrer-policy',
  'permissions-policy',
] as const;

const DISCLOSURE_HEADERS = ['server', 'x-powered-by', 'x-aspnet-version', 'x-generator'] as const;

@Injectable()
export class ScannerService {
  private readonly logger = new Logger(ScannerService.name);

  validatePublicUrl(rawUrl: string): URL {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl.trim());
    } catch {
      throw new BadRequestException('La URL proporcionada no tiene un formato válido (usa http:// o https://).');
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new BadRequestException('Solo se permiten URLs con protocolo HTTP o HTTPS.');
    }

    const hostname = parsed.hostname.toLowerCase();
    if (
      hostname === 'localhost' ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal') ||
      this.isPrivateIp(hostname)
    ) {
      throw new BadRequestException(
        'Por seguridad (anti-SSRF), no se permite inspeccionar direcciones locales o redes privadas.',
      );
    }

    return parsed;
  }

  async inspectHeaders(rawUrl: string): Promise<ScanFindings> {
    const parsedUrl = this.validatePublicUrl(rawUrl);

    // Resolución DNS previa para mitigar SSRF hacia IPs privadas/metadatos
    try {
      const addresses = await lookup(parsedUrl.hostname, { all: true });
      for (const entry of addresses) {
        if (this.isPrivateIp(entry.address)) {
          throw new BadRequestException(
            'El dominio objetivo resuelve a una dirección IP privada/restringida y fue bloqueado por protección anti-SSRF.',
          );
        }
      }
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      this.logger.warn(`No se pudo resolver DNS para ${parsedUrl.hostname}: ${(error as Error).message}`);
    }

    const startedAt = Date.now();
    let response: Response;

    try {
      response = await fetch(parsedUrl.toString(), {
        method: 'HEAD',
        redirect: 'follow',
        headers: {
          'User-Agent': 'SecPulseAI-PassiveHeaderScanner/1.0 (Defensive Audit)',
        },
        signal: AbortSignal.timeout(8_000),
      });

      // Algunos servidores rechazan HEAD (405/501); hacemos GET ligero pasivo sin consumir cuerpo masivo
      if (response.status === 405 || response.status === 501) {
        response = await fetch(parsedUrl.toString(), {
          method: 'GET',
          redirect: 'follow',
          headers: {
            'User-Agent': 'SecPulseAI-PassiveHeaderScanner/1.0 (Defensive Audit)',
          },
          signal: AbortSignal.timeout(8_000),
        });
        await response.body?.cancel().catch(() => undefined);
      }
    } catch (error) {
      const elapsed = Date.now() - startedAt;
      this.logger.warn(`Inspección pasiva fallida para ${parsedUrl.toString()}: ${(error as Error).message}`);
      return {
        requestedUrl: parsedUrl.toString(),
        finalUrl: parsedUrl.toString(),
        httpsEnabled: parsedUrl.protocol === 'https:',
        statusCode: 0,
        responseTimeMs: elapsed,
        securityScore: 0,
        presentHeaders: {},
        missingHeaders: [...RECOMMENDED_SECURITY_HEADERS],
        disclosureHeaders: {},
        cookieWarnings: [],
        notes: [
          `No se pudo establecer conexión HTTP pasiva con el destino (${(error as Error).message}).`,
          'El análisis continuará evaluando buenas prácticas recomendadas para el endpoint indicado.',
        ],
      };
    }

    const responseTimeMs = Date.now() - startedAt;
    const finalUrl = response.url || parsedUrl.toString();
    const httpsEnabled = finalUrl.startsWith('https://');

    const presentHeaders: Record<string, string> = {};
    const missingHeaders: string[] = [];

    for (const header of RECOMMENDED_SECURITY_HEADERS) {
      const value = response.headers.get(header);
      if (value) {
        presentHeaders[header] = value;
      } else {
        missingHeaders.push(header);
      }
    }

    const disclosureHeaders: Record<string, string> = {};
    for (const header of DISCLOSURE_HEADERS) {
      const value = response.headers.get(header);
      if (value) {
        disclosureHeaders[header] = value;
      }
    }

    const cookieWarnings: string[] = [];
    const setCookieHeader = response.headers.get('set-cookie');
    if (setCookieHeader) {
      const lower = setCookieHeader.toLowerCase();
      if (!lower.includes('httponly')) {
        cookieWarnings.push('Cookie detectada sin atributo HttpOnly.');
      }
      if (!lower.includes('secure')) {
        cookieWarnings.push('Cookie detectada sin atributo Secure.');
      }
      if (!lower.includes('samesite')) {
        cookieWarnings.push('Cookie detectada sin atributo SameSite.');
      }
    }

    const notes: string[] = [];
    if (!httpsEnabled) {
      notes.push('El recurso final no se sirve sobre HTTPS.');
    }
    if (Object.keys(disclosureHeaders).length > 0) {
      notes.push(
        `Se detectaron cabeceras que exponen tecnología/versión del servidor: ${Object.keys(disclosureHeaders).join(', ')}.`,
      );
    }
    if (missingHeaders.length === 0 && httpsEnabled && cookieWarnings.length === 0) {
      notes.push('Todas las cabeceras principales de endurecimiento HTTP están presentes.');
    }

    // Cálculo de puntaje pasivo (0 - 100)
    let score = 100;
    if (!httpsEnabled) score -= 25;
    score -= missingHeaders.length * 10;
    score -= Object.keys(disclosureHeaders).length * 5;
    score -= cookieWarnings.length * 5;
    const securityScore = Math.max(0, Math.min(100, score));

    return {
      requestedUrl: parsedUrl.toString(),
      finalUrl,
      httpsEnabled,
      statusCode: response.status,
      responseTimeMs,
      securityScore,
      presentHeaders,
      missingHeaders,
      disclosureHeaders,
      cookieWarnings,
      notes,
    };
  }

  private isPrivateIp(host: string): boolean {
    const ipVersion = isIP(host);
    if (ipVersion === 0) {
      return false;
    }

    if (ipVersion === 4) {
      const parts = host.split('.').map(Number);
      const [a, b] = parts;
      if (a === 10) return true;
      if (a === 127) return true;
      if (a === 0) return true;
      if (a === 169 && b === 254) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      if (a === 100 && b >= 64 && b <= 127) return true;
      return false;
    }

    const normalized = host.toLowerCase();
    return (
      normalized === '::1' ||
      normalized === '::' ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe80')
    );
  }
}
