import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ScanType } from '../audits/dto/create-audit.dto';
import { RawHeadersSnapshot } from '../audits/entities/audit.entity';

type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

const SECURITY_SYSTEM_PROMPT = `Eres SecPulse AI, un ingeniero senior de AppSec y ciberseguridad defensiva.
Tu tarea es realizar un análisis estrictamente defensivo sobre el código fuente o los hallazgos pasivos de cabeceras HTTP proporcionados.
REGLAS ESTRICTAS DE FORMATO Y CONTENIDO:
1. Nunca generes exploits activos, payloads ofensivos ni instrucciones de ataque.
2. Clasifica los hallazgos según OWASP Top 10 y CWE aplicables.
3. Responde siempre en español en formato Markdown limpio con estas secciones exactas:
   - # Reporte de Auditoría — SecPulse AI
   - ## Resumen Ejecutivo (incluye una línea con **Nivel de riesgo global**: CRITICAL | HIGH | MEDIUM | LOW)
   - ## Hallazgos Detectados
     OBLIGATORIO: Incluye SIEMPRE una tabla Markdown con exactamente estas 5 columnas:
     | ID | Severidad | Vulnerabilidad / Vector | Ubicación / Cabecera | Impacto |
     Usa únicamente estas etiquetas en la columna Severidad: Crítica, Alta, Media o Baja.
   - ## Detalle Técnico y Recomendaciones
     Explica brevemente cada hallazgo (ID, CWE/OWASP y mitigación concreta).
   - ## Código / Configuración Parcheada
     Incluye un único bloque de código fenced (ready-to-copy) con el código o configuración corregida.`;

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);

  constructor(private readonly configService: ConfigService) {}

  async generateSecurityReport(params: {
    scanType: ScanType;
    targetInput: string;
    rawHeaders?: RawHeadersSnapshot | null;
  }): Promise<string> {
    const apiUrl = this.configService.get<string>(
      'AI_API_URL',
      'https://api.openai.com/v1/chat/completions',
    );
    const apiKey = this.configService.get<string>('AI_API_KEY', '').trim();
    const model = this.configService.get<string>('AI_MODEL', 'gpt-4o-mini');
    const mockMode = this.configService.get<string>('AI_MOCK_MODE', 'true') === 'true';

    if (mockMode || !apiKey) {
      this.logger.log(
        'Ejecutando motor heurístico local de análisis defensivo (AI_MOCK_MODE activo o sin AI_API_KEY).',
      );
      return this.generateDeterministicReport(params);
    }

    const userPrompt =
      params.scanType === ScanType.CODE
        ? `Analiza defensivamente el siguiente fragmento de código fuente, completa la tabla de Hallazgos Detectados con las 5 columnas requeridas y entrega el parche seguro:\n\n\`\`\`\n${params.targetInput}\n\`\`\``
        : `Analiza defensivamente la postura de seguridad pasiva de la URL "${params.targetInput}" con base en la inspección pasiva de cabeceras HTTP, completa la tabla de Hallazgos Detectados con las 5 columnas requeridas y entrega la configuración parcheada:\n\n${JSON.stringify(params.rawHeaders, null, 2)}`;

    try {
      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          messages: [
            { role: 'system', content: SECURITY_SYSTEM_PROMPT },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: AbortSignal.timeout(30_000),
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        this.logger.error(`Error del proveedor LLM (${response.status}): ${errBody}`);
        return this.generateDeterministicReport(params);
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = data.choices?.[0]?.message?.content?.trim();

      if (!content) {
        this.logger.warn('Respuesta vacía del LLM; usando análisis heurístico de respaldo.');
        return this.generateDeterministicReport(params);
      }

      return content;
    } catch (error) {
      this.logger.error(`Fallo al invocar el LLM: ${(error as Error).message}. Usando análisis de respaldo.`);
      return this.generateDeterministicReport(params);
    }
  }

  private generateDeterministicReport(params: {
    scanType: ScanType;
    targetInput: string;
    rawHeaders?: RawHeadersSnapshot | null;
  }): string {
    if (params.scanType === ScanType.URL) {
      return this.analyzeUrlHeuristically(params.targetInput, params.rawHeaders);
    }
    return this.analyzeCodeHeuristically(params.targetInput);
  }

  private analyzeUrlHeuristically(url: string, findings?: RawHeadersSnapshot | null): string {
    const missing = findings?.missingHeaders ?? [];
    const disclosures = findings?.disclosureHeaders ?? {};
    const cookieWarnings = findings?.cookieWarnings ?? [];
    const httpsEnabled = findings?.httpsEnabled ?? url.startsWith('https://');
    const score = findings?.securityScore ?? 50;

    let riskLevel: RiskLevel = 'LOW';
    if (!httpsEnabled || score < 40) {
      riskLevel = 'HIGH';
    } else if (missing.length >= 3 || cookieWarnings.length > 0 || score < 75) {
      riskLevel = 'MEDIUM';
    }

    interface TableRow {
      id: string;
      severity: 'Crítica' | 'Alta' | 'Media' | 'Baja';
      vector: string;
      location: string;
      impact: string;
      detail: string;
    }

    const rows: TableRow[] = [];
    const addRow = (
      severity: TableRow['severity'],
      vector: string,
      location: string,
      impact: string,
      detail: string,
    ) => {
      rows.push({
        id: `WEB-${String(rows.length + 1).padStart(2, '0')}`,
        severity,
        vector,
        location,
        impact,
        detail,
      });
    };

    if (!httpsEnabled) {
      addRow(
        'Alta',
        'Transporte sin cifrado HTTPS (CWE-319)',
        'Protocolo HTTP',
        'Exposición de tráfico y credenciales en tránsito ante intercepción MitM.',
        'Habilita TLS 1.2/1.3 y fuerza redirección permanente 301 de HTTP a HTTPS.',
      );
    }
    if (missing.includes('strict-transport-security')) {
      addRow(
        'Media',
        'Ausencia de HSTS',
        '`Strict-Transport-Security`',
        'Posible degradación de protocolo (SSL Stripping) en conexiones iniciales.',
        'Agrega `Strict-Transport-Security: max-age=31536000; includeSubDomains; preload`.',
      );
    }
    if (missing.includes('content-security-policy')) {
      addRow(
        'Media',
        'Ausencia de política CSP (CWE-79)',
        '`Content-Security-Policy`',
        'Mayor superficie de impacto ante inyección de scripts XSS.',
        'Define una política CSP restrictiva limitando `default-src` y `script-src` a `\'self\'`.',
      );
    }
    if (missing.includes('x-frame-options')) {
      addRow(
        'Media',
        'Riesgo de Clickjacking (CWE-1021)',
        '`X-Frame-Options`',
        'El sitio puede incrustarse en iframes maliciosos para engañar usuarios.',
        'Configura `X-Frame-Options: DENY` y `frame-ancestors \'none\'` en CSP.',
      );
    }
    if (missing.includes('x-content-type-options')) {
      addRow(
        'Baja',
        'MIME Sniffing habilitado',
        '`X-Content-Type-Options`',
        'Los navegadores pueden interpretar recursos con tipos MIME no previstos.',
        'Agrega `X-Content-Type-Options: nosniff` en todas las respuestas.',
      );
    }
    if (missing.includes('referrer-policy') || missing.includes('permissions-policy')) {
      addRow(
        'Baja',
        'Falta de cabeceras de privacidad',
        '`Referrer-Policy` / `Permissions-Policy`',
        'Posible fuga de URLs referidas o acceso no restringido a APIs del navegador.',
        'Establece `Referrer-Policy: strict-origin-when-cross-origin` y deshabilita permisos innecesarios.',
      );
    }
    for (const [hdr, val] of Object.entries(disclosures)) {
      addRow(
        'Baja',
        'Exposición de tecnología del servidor (CWE-200)',
        `\`${hdr}: ${val}\``,
        'Facilita reconocimiento pasivo de versiones para ataques dirigidos.',
        `Oculta o elimina la cabecera \`${hdr}\` en tu proxy inverso o framework.`,
      );
    }
    for (const cw of cookieWarnings) {
      addRow(
        'Media',
        'Cookie sin banderas de endurecimiento (CWE-614)',
        '`Set-Cookie`',
        cw,
        'Emite cookies de sesión con `HttpOnly; Secure; SameSite=Lax`.',
      );
    }

    if (rows.length === 0) {
      addRow(
        'Baja',
        'Sin ausencias críticas en cabeceras HTTP',
        'Cabeceras de respuesta',
        'La postura pasiva cumple con los controles principales de endurecimiento.',
        'Mantén monitoreo periódico de cabeceras y renovación automática de certificados TLS.',
      );
    }

    const tableRows = rows
      .map(
        (r) =>
          `| ${r.id} | ${r.severity} | ${r.vector} | ${r.location} | ${r.impact} |`,
      )
      .join('\n');

    const details = rows
      .map((r) => `- **${r.id} (${r.severity}) — ${r.vector}**: ${r.detail}`)
      .join('\n');

    return `# Reporte de Auditoría Pasiva Web — SecPulse AI

## Resumen Ejecutivo
- **Objetivo analizado**: \`${findings?.finalUrl ?? url}\`
- **Código HTTP**: \`${findings?.statusCode ?? 'N/A'}\` (${findings?.responseTimeMs ?? 0} ms)
- **Puntaje pasivo de cabeceras**: **${score}/100**
- **Nivel de riesgo global**: **${riskLevel}**

## Hallazgos Detectados

| ID | Severidad | Vulnerabilidad / Vector | Ubicación / Cabecera | Impacto |
| --- | --- | --- | --- | --- |
${tableRows}

## Detalle Técnico y Recomendaciones
${details}

## Código / Configuración Parcheada
\`\`\`nginx
# Configuración recomendada de cabeceras seguras (Nginx / Reverse Proxy)
server_tokens off;

add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; frame-ancestors 'none'; base-uri 'self';" always;
add_header X-Frame-Options "DENY" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "geolocation=(), microphone=(), camera=()" always;
proxy_hide_header X-Powered-By;
\`\`\`

> *Nota: Este análisis es estrictamente pasivo y se limita a cabeceras HTTP públicas.*`;
  }

  private analyzeCodeHeuristically(code: string): string {
    interface PatternCheck {
      severity: RiskLevel;
      severityLabel: 'Crítica' | 'Alta' | 'Media' | 'Baja';
      title: string;
      location: string;
      cwe: string;
      impact: string;
      regex: RegExp;
      detail: string;
      patch: string;
    }

    const checks: PatternCheck[] = [
      {
        severity: 'CRITICAL',
        severityLabel: 'Crítica',
        title: 'Inyección SQL por concatenación (CWE-89)',
        location: 'Construcción de consulta SQL',
        cwe: 'CWE-89 / OWASP A03:2021',
        impact: 'Lectura, modificación o borrado no autorizado de la base de datos.',
        regex: /(SELECT|INSERT|UPDATE|DELETE)\b[\s\S]{0,120}(\+\s*[a-zA-Z0-9_.[\]]+|\$\{[^}]+\})/i,
        detail:
          'Se detectó una consulta SQL construida mediante concatenación o interpolación directa de entrada externa. Sustitúyela por consultas parametrizadas.',
        patch: `// Parche seguro: usa consultas parametrizadas (prepared statements)
const result = await db.query(
  'SELECT id, email, role FROM users WHERE id = $1',
  [req.query.id],
);`,
      },
      {
        severity: 'CRITICAL',
        severityLabel: 'Crítica',
        title: 'Ejecución dinámica de código/comandos (CWE-94/78)',
        location: '`eval` / `exec`',
        cwe: 'CWE-94 / CWE-78',
        impact: 'Ejecución remota de código arbitrario (RCE) en el servidor.',
        regex: /\b(eval|new Function|execSync|child_process\.exec)\s*\(/i,
        detail:
          'El uso de `eval`, `new Function` o ejecución de shell sin lista blanca permite ejecución remota de código si recibe datos externos.',
        patch: `// Parche seguro: elimina eval/exec y valida contra una lista blanca explícita
import { execFile } from 'node:child_process';

const ALLOWED_ARGS = new Set(['status', 'version']);
if (!ALLOWED_ARGS.has(userArg)) {
  throw new Error('Argumento no permitido');
}
execFile('/usr/bin/my-safe-cli', [userArg], { shell: false });`,
      },
      {
        severity: 'HIGH',
        severityLabel: 'Alta',
        title: 'Cross-Site Scripting — XSS (CWE-79)',
        location: '`innerHTML` / `dangerouslySetInnerHTML`',
        cwe: 'CWE-79 / OWASP A03:2021',
        impact: 'Ejecución de scripts maliciosos en el navegador y robo de sesiones.',
        regex: /(dangerouslySetInnerHTML|innerHTML\s*=|document\.write\s*\()/i,
        detail:
          'Inyectar HTML crudo directamente en el DOM puede permitir ejecución de JavaScript malicioso en el navegador de los usuarios.',
        patch: `// Parche seguro: renderiza texto plano o sanitiza HTML con DOMPurify
import DOMPurify from 'dompurify';

const safeHtml = DOMPurify.sanitize(untrustedInput, { USE_PROFILES: { html: true } });`,
      },
      {
        severity: 'HIGH',
        severityLabel: 'Alta',
        title: 'Credencial o secreto hardcodeado (CWE-798)',
        location: 'Literal de clave/secreto en código',
        cwe: 'CWE-798 / OWASP A07:2021',
        impact: 'Compromiso de APIs externas o cuentas ante fuga del repositorio.',
        regex: /(api[_-]?key|secret|password|passwd|jwt[_-]?secret|token)\s*[:=]\s*['"`][^'"`\s]{6,}['"`]/i,
        detail:
          'Se detectó un valor literal asignado a una variable de credencial. Rota esa clave inmediatamente y cárgala desde variables de entorno.',
        patch: `// Parche seguro: carga secretos exclusivamente desde variables de entorno
const secret = process.env.APP_SECRET;
if (!secret) {
  throw new Error('Falta configurar la variable de entorno APP_SECRET');
}`,
      },
      {
        severity: 'MEDIUM',
        severityLabel: 'Media',
        title: 'Criptografía débil o PRNG inseguro (CWE-327)',
        location: '`md5` / `sha1` / `Math.random`',
        cwe: 'CWE-327 / CWE-338',
        impact: 'Tokens predecibles o hashes vulnerables a colisiones y fuerza bruta.',
        regex: /(createHash\s*\(\s*['"`](md5|sha1)['"`]\)|Math\.random\s*\()/i,
        detail:
          'MD5, SHA-1 y Math.random() no son seguros para contraseñas, firmas ni generación de tokens de sesión.',
        patch: `// Parche seguro: usa crypto.randomBytes y scrypt/argon2 para contraseñas
import { randomBytes, scryptSync } from 'node:crypto';

const token = randomBytes(32).toString('hex');
const salt = randomBytes(16).toString('hex');
const passwordHash = scryptSync(plainPassword, salt, 64).toString('hex');`,
      },
    ];

    const matched = checks.filter((check) => check.regex.test(code));
    const severityOrder: Record<RiskLevel, number> = {
      LOW: 1,
      MEDIUM: 2,
      HIGH: 3,
      CRITICAL: 4,
    };

    const highestRisk: RiskLevel =
      matched.length === 0
        ? 'LOW'
        : matched.reduce<RiskLevel>(
            (acc, curr) => (severityOrder[curr.severity] > severityOrder[acc] ? curr.severity : acc),
            'LOW',
          );

    const tableRows =
      matched.length > 0
        ? matched
            .map(
              (item, index) =>
                `| CODE-${String(index + 1).padStart(2, '0')} | ${item.severityLabel} | ${item.title} | ${item.location} | ${item.impact} |`,
            )
            .join('\n')
        : `| CODE-01 | Baja | Sin patrones críticos obvios detectados | Fragmento analizado | No se detectaron vectores clásicos de inyección, XSS o secretos literales. |`;

    const detailsMarkdown =
      matched.length > 0
        ? matched
            .map(
              (item, index) =>
                `- **CODE-${String(index + 1).padStart(2, '0')} (${item.severityLabel}) — ${item.title}** (\`${item.cwe}\`): ${item.detail}`,
            )
            .join('\n')
        : `- **CODE-01 (Baja)**: Complementa esta revisión con validación estricta de esquemas, control de autorización y análisis de dependencias (\`npm audit\`).`;

    const combinedPatch =
      matched.length > 0
        ? matched.map((item) => item.patch).join('\n\n')
        : `// Buenas prácticas defensivas recomendadas (validación de entrada)
import { z } from 'zod';

const InputSchema = z.object({
  id: z.string().uuid(),
});

export function handleRequest(rawInput: unknown) {
  const { id } = InputSchema.parse(rawInput);
  return { ok: true, id };
}`;

    return `# Reporte de Auditoría Estática de Código — SecPulse AI

## Resumen Ejecutivo
- **Tipo de auditoría**: Análisis defensivo de código fuente
- **Longitud analizada**: ${code.length} caracteres
- **Hallazgos identificados**: ${matched.length}
- **Nivel de riesgo global**: **${highestRisk}**

## Hallazgos Detectados

| ID | Severidad | Vulnerabilidad / Vector | Ubicación / Cabecera | Impacto |
| --- | --- | --- | --- | --- |
${tableRows}

## Detalle Técnico y Recomendaciones
${detailsMarkdown}

## Código / Configuración Parcheada
\`\`\`typescript
${combinedPatch}
\`\`\``;
  }
}
