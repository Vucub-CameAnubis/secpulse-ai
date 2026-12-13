import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditType } from '../audits/dto/create-audit.dto';
import { RiskLevel, ScanFindings } from '../audits/entities/audit.entity';

export interface AiSecurityAnalysis {
  riskLevel: RiskLevel;
  reportMarkdown: string;
  remediationPatch: string;
}

const SECURITY_SYSTEM_PROMPT = `Eres SecPulse AI, un ingeniero senior de AppSec y ciberseguridad defensiva.
Tu tarea es realizar un análisis estrictamente defensivo sobre el código fuente o los hallazgos pasivos de cabeceras HTTP proporcionados.
REGLAS:
1. Nunca generes exploits activos, payloads ofensivos ni instrucciones de ataque.
2. Clasifica los hallazgos según OWASP Top 10 y CWE aplicables.
3. Responde ÚNICAMENTE en español con un objeto JSON válido con las claves exactas:
   - "riskLevel": "LOW" | "MEDIUM" | "HIGH" | "CRITICAL"
   - "reportMarkdown": reporte detallado en Markdown (Resumen Ejecutivo, Hallazgos con severidad, Recomendaciones de endurecimiento)
   - "remediationPatch": bloque de código o configuración listo para copiar y aplicar como parche defensivo (sin fences Markdown).`;

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);

  constructor(private readonly configService: ConfigService) {}

  async generateSecurityReport(params: {
    type: AuditType;
    target: string;
    scanFindings?: ScanFindings | null;
  }): Promise<AiSecurityAnalysis> {
    const apiUrl = this.configService.get<string>(
      'AI_API_URL',
      'https://api.openai.com/v1/chat/completions',
    );
    const apiKey = this.configService.get<string>('AI_API_KEY', '').trim();
    const model = this.configService.get<string>('AI_MODEL', 'gpt-4o-mini');
    const mockMode = this.configService.get<string>('AI_MOCK_MODE', 'true') === 'true';

    if (mockMode || !apiKey) {
      this.logger.log('Ejecutando motor heurístico local de análisis defensivo (AI_MOCK_MODE activo o sin AI_API_KEY).');
      return this.generateDeterministicAnalysis(params);
    }

    const userPrompt =
      params.type === AuditType.CODE
        ? `Analiza defensivamente el siguiente fragmento de código fuente y propone un parche seguro:\n\n\`\`\`\n${params.target}\n\`\`\``
        : `Analiza defensivamente la postura de seguridad pasiva de la URL "${params.target}" con base en la inspección pasiva de cabeceras HTTP:\n\n${JSON.stringify(params.scanFindings, null, 2)}`;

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
          response_format: { type: 'json_object' },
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
        return this.generateDeterministicAnalysis(params);
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const rawContent = data.choices?.[0]?.message?.content;

      if (!rawContent) {
        this.logger.warn('Respuesta vacía del LLM; usando análisis heurístico de respaldo.');
        return this.generateDeterministicAnalysis(params);
      }

      const parsed = JSON.parse(rawContent) as Partial<AiSecurityAnalysis>;
      const validRisks: RiskLevel[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
      const riskLevel: RiskLevel = validRisks.includes(parsed.riskLevel as RiskLevel)
        ? (parsed.riskLevel as RiskLevel)
        : 'MEDIUM';

      return {
        riskLevel,
        reportMarkdown:
          typeof parsed.reportMarkdown === 'string' && parsed.reportMarkdown.trim().length > 0
            ? parsed.reportMarkdown
            : this.generateDeterministicAnalysis(params).reportMarkdown,
        remediationPatch:
          typeof parsed.remediationPatch === 'string' && parsed.remediationPatch.trim().length > 0
            ? parsed.remediationPatch
            : this.generateDeterministicAnalysis(params).remediationPatch,
      };
    } catch (error) {
      this.logger.error(`Fallo al invocar el LLM: ${(error as Error).message}. Usando análisis de respaldo.`);
      return this.generateDeterministicAnalysis(params);
    }
  }

  private generateDeterministicAnalysis(params: {
    type: AuditType;
    target: string;
    scanFindings?: ScanFindings | null;
  }): AiSecurityAnalysis {
    if (params.type === AuditType.URL) {
      return this.analyzeUrlHeuristically(params.target, params.scanFindings);
    }
    return this.analyzeCodeHeuristically(params.target);
  }

  private analyzeUrlHeuristically(url: string, findings?: ScanFindings | null): AiSecurityAnalysis {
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

    const findingLines: string[] = [];
    if (!httpsEnabled) {
      findingLines.push(
        '- **[ALTA] Transporte sin cifrado HTTPS (CWE-319)**: El endpoint responde sobre HTTP plano, exponiendo tráfico y credenciales a intercepción.',
      );
    }
    if (missing.includes('strict-transport-security')) {
      findingLines.push(
        '- **[MEDIA] Ausencia de `Strict-Transport-Security` (HSTS)**: Permite ataques de degradación de protocolo (SSL Stripping).',
      );
    }
    if (missing.includes('content-security-policy')) {
      findingLines.push(
        '- **[MEDIA] Ausencia de `Content-Security-Policy` (CSP, CWE-79)**: Incrementa la superficie de impacto ante inyecciones XSS.',
      );
    }
    if (missing.includes('x-frame-options')) {
      findingLines.push(
        '- **[BAJA/MEDIA] Ausencia de `X-Frame-Options` (CWE-1021)**: Riesgo de Clickjacking al permitir incrustación en iframes externos.',
      );
    }
    if (missing.includes('x-content-type-options')) {
      findingLines.push(
        '- **[BAJA] Ausencia de `X-Content-Type-Options: nosniff`**: Los navegadores podrían inferir tipos MIME de forma insegura.',
      );
    }
    if (missing.includes('referrer-policy') || missing.includes('permissions-policy')) {
      findingLines.push(
        '- **[BAJA] Faltan cabeceras de privacidad (`Referrer-Policy` / `Permissions-Policy`)**: Se recomienda restringir fuga de URLs referidas y APIs sensibles del navegador.',
      );
    }
    for (const [hdr, val] of Object.entries(disclosures)) {
      findingLines.push(
        `- **[BAJA] Exposición de tecnología en \`${hdr}: ${val}\` (CWE-200)**: Oculta versiones del servidor para dificultar el reconocimiento pasivo.`,
      );
    }
    for (const cw of cookieWarnings) {
      findingLines.push(`- **[MEDIA] Endurecimiento de Cookies (CWE-614)**: ${cw}`);
    }
    if (findingLines.length === 0) {
      findingLines.push(
        '- **[INFORMATIVO] Postura sólida de cabeceras**: No se detectaron ausencias críticas en la inspección pasiva.',
      );
    }

    const reportMarkdown = `# Reporte de Auditoría Pasiva Web — SecPulse AI

## Resumen Ejecutivo
- **Objetivo analizado**: \`${findings?.finalUrl ?? url}\`
- **Código HTTP**: \`${findings?.statusCode ?? 'N/A'}\` (${findings?.responseTimeMs ?? 0} ms)
- **Puntaje pasivo de cabeceras**: **${score}/100**
- **Nivel de riesgo estimado**: **${riskLevel}**

## Hallazgos Detectados (Inspección Pasiva)
${findingLines.join('\n')}

## Recomendaciones Defensivas (OWASP Secure Headers)
1. Fuerza redirección permanente \`301\` a HTTPS y habilita HSTS con \`includeSubDomains\`.
2. Define una política \`Content-Security-Policy\` restrictiva evitando \`unsafe-inline\` y \`unsafe-eval\`.
3. Elimina cabeceras de fingerprint (\`X-Powered-By\`, versión en \`Server\`).
4. Asegúrate de emitir cookies de sesión con \`HttpOnly; Secure; SameSite=Lax\`.

> *Nota: Este análisis es estrictamente pasivo y se limita a cabeceras HTTP públicas.*`;

    const remediationPatch = `# Configuración recomendada de cabeceras seguras (Nginx / Reverse Proxy)
server_tokens off;

add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; frame-ancestors 'none'; base-uri 'self';" always;
add_header X-Frame-Options "DENY" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "geolocation=(), microphone=(), camera=()" always;
proxy_hide_header X-Powered-By;`;

    return {
      riskLevel,
      reportMarkdown,
      remediationPatch,
    };
  }

  private analyzeCodeHeuristically(code: string): AiSecurityAnalysis {
    interface PatternCheck {
      id: string;
      severity: RiskLevel;
      title: string;
      cwe: string;
      regex: RegExp;
      detail: string;
      patch: string;
    }

    const checks: PatternCheck[] = [
      {
        id: 'sqli',
        severity: 'CRITICAL',
        title: 'Posible Inyección SQL por concatenación de cadenas',
        cwe: 'CWE-89 / OWASP A03:2021',
        regex: /(SELECT|INSERT|UPDATE|DELETE)\b[\s\S]{0,120}(\+\s*[a-zA-Z0-9_.[\]]+|\$\{[^}]+\})/i,
        detail:
          'Se detectó una consulta SQL construida mediante concatenación o interpolación directa de entrada potencialmente no confiable.',
        patch: `// Parche seguro: usa consultas parametrizadas (prepared statements)
const result = await db.query(
  'SELECT id, email, role FROM users WHERE id = $1',
  [req.query.id],
);`,
      },
      {
        id: 'code-exec',
        severity: 'CRITICAL',
        title: 'Ejecución dinámica de código o comandos del sistema',
        cwe: 'CWE-94 / CWE-78',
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
        id: 'xss',
        severity: 'HIGH',
        title: 'Riesgo de Cross-Site Scripting (XSS)',
        cwe: 'CWE-79 / OWASP A03:2021',
        regex: /(dangerouslySetInnerHTML|innerHTML\s*=|document\.write\s*\()/i,
        detail:
          'Inyectar HTML crudo directamente en el DOM puede permitir ejecución de JavaScript malicioso en el navegador de los usuarios.',
        patch: `// Parche seguro: renderiza texto plano o sanitiza HTML con DOMPurify
import DOMPurify from 'dompurify';

const safeHtml = DOMPurify.sanitize(untrustedInput, { USE_PROFILES: { html: true } });
// En React prefiere renderizado declarativo: <div>{untrustedInput}</div>`,
      },
      {
        id: 'secrets',
        severity: 'HIGH',
        title: 'Posible credencial o secreto hardcodeado en el código',
        cwe: 'CWE-798 / OWASP A07:2021',
        regex: /(api[_-]?key|secret|password|passwd|jwt[_-]?secret|token)\s*[:=]\s*['"`][^'"`\s]{6,}['"`]/i,
        detail:
          'Se detectó un valor literal asignado a una variable de credencial. Los secretos nunca deben almacenarse en el código fuente.',
        patch: `// Parche seguro: carga secretos exclusivamente desde variables de entorno
const secret = process.env.APP_SECRET;
if (!secret) {
  throw new Error('Falta configurar la variable de entorno APP_SECRET');
}`,
      },
      {
        id: 'weak-crypto',
        severity: 'MEDIUM',
        title: 'Uso de algoritmo criptográfico débil o PRNG inseguro',
        cwe: 'CWE-327 / CWE-338',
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

    const findingsMarkdown =
      matched.length > 0
        ? matched
            .map(
              (item, index) =>
                `### ${index + 1}. [${item.severity}] ${item.title}\n- **Referencia**: \`${item.cwe}\`\n- **Descripción**: ${item.detail}`,
            )
            .join('\n\n')
        : `### 1. [LOW] Sin patrones críticos obvios detectados\n- **Observación**: No se identificaron patrones clásicos de inyección SQL, XSS directo, \`eval\` ni secretos literales.\n- **Recomendación**: Complementa esta revisión con pruebas unitarias de autorización, validación estricta de esquemas y análisis de dependencias (\`npm audit\`).`;

    const combinedPatch =
      matched.length > 0
        ? matched.map((item) => item.patch).join('\n\n')
        : `// Buenas prácticas defensivas recomendadas (validación de entrada + manejo seguro)
import { z } from 'zod';

const InputSchema = z.object({
  id: z.string().uuid(),
});

export function handleRequest(rawInput: unknown) {
  const { id } = InputSchema.parse(rawInput);
  return { ok: true, id };
}`;

    const reportMarkdown = `# Reporte de Auditoría Estática de Código — SecPulse AI

## Resumen Ejecutivo
- **Tipo de auditoría**: Análisis defensivo de código fuente
- **Longitud analizada**: ${code.length} caracteres
- **Hallazgos identificados**: ${matched.length}
- **Nivel de riesgo global**: **${highestRisk}**

## Hallazgos Detallados
${findingsMarkdown}

## Checklist de Remediación Defensiva
1. Valida y tipa toda entrada externa en los bordes de la aplicación (DTOs / esquemas estrictos).
2. Aplica principio de mínimo privilegio en consultas a base de datos y permisos de ejecución.
3. Mantén secretos fuera del código fuente mediante variables de entorno y rotación periódica.
4. Ejecuta el parche propuesto en la sección inferior y valida con pruebas automatizadas.`;

    return {
      riskLevel: highestRisk,
      reportMarkdown,
      remediationPatch: combinedPatch,
    };
  }
}
