'use client';

import { Children, isValidElement, ReactNode, useMemo, useState } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Check,
  Copy,
  RotateCcw,
  ShieldCheck,
  ShieldAlert,
  Terminal,
  Globe,
  RefreshCw,
  AlertTriangle,
  Loader2,
} from 'lucide-react';
import { retryAudit, type AuditResponse } from '@/lib/api';

type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

interface SecurityReportProps {
  audit: AuditResponse;
  onNewAudit: () => void;
  onRetryStarted?: (updated: AuditResponse) => void;
}

const RISK_STYLES: Record<RiskLevel, { badge: string; label: string }> = {
  LOW: {
    badge: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    label: 'RIESGO BAJO',
  },
  MEDIUM: {
    badge: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
    label: 'RIESGO MEDIO',
  },
  HIGH: {
    badge: 'border-orange-500/40 bg-orange-500/15 text-orange-300',
    label: 'RIESGO ALTO',
  },
  CRITICAL: {
    badge: 'border-rose-500/50 bg-rose-500/15 text-rose-300',
    label: 'RIESGO CRÍTICO',
  },
};

function extractPlainText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractPlainText).join('');
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractPlainText(node.props.children);
  }
  return '';
}

function getSeverityBadge(cellText: string): { label: string; className: string } | null {
  const normalized = cellText
    .trim()
    .replace(/^[\[\(\*`]+|[\]\)\*`]+$/g, '')
    .trim()
    .toLowerCase();

  if (normalized === 'crítica' || normalized === 'critica' || normalized === 'critical') {
    return {
      label: 'Crítica',
      className: 'border-rose-500/50 bg-rose-500/15 text-rose-300',
    };
  }
  if (normalized === 'alta' || normalized === 'high') {
    return {
      label: 'Alta',
      className: 'border-orange-500/50 bg-orange-500/15 text-orange-300',
    };
  }
  if (normalized === 'media' || normalized === 'medium' || normalized === 'medio') {
    return {
      label: 'Media',
      className: 'border-amber-500/50 bg-amber-500/15 text-amber-300',
    };
  }
  if (normalized === 'baja' || normalized === 'low' || normalized === 'bajo') {
    return {
      label: 'Baja',
      className: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    };
  }
  if (normalized === 'informativa' || normalized === 'informativo' || normalized === 'info') {
    return {
      label: 'Informativa',
      className: 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300',
    };
  }
  return null;
}

const MARKDOWN_COMPONENTS: Components = {
  table: ({ children }) => (
    <div className="my-5 rounded-xl border border-slate-800 overflow-x-auto shadow-lg shadow-black/30 bg-cyber-950/60">
      <table className="w-full border-collapse text-left text-sm">{children}</table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="bg-slate-900/90 border-b border-slate-800">{children}</thead>
  ),
  tbody: ({ children }) => <tbody className="divide-y divide-slate-800/70">{children}</tbody>,
  tr: ({ children }) => (
    <tr className="odd:bg-slate-900/25 even:bg-cyber-950/35 hover:bg-slate-800/40 transition-colors">
      {children}
    </tr>
  ),
  th: ({ children }) => (
    <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-cyan-400 whitespace-nowrap">
      {children}
    </th>
  ),
  td: ({ children }) => {
    const rawText = Children.toArray(children).map(extractPlainText).join('').trim();
    const severityBadge = getSeverityBadge(rawText);

    return (
      <td className="px-4 py-3 text-xs sm:text-sm text-slate-300 align-top leading-relaxed">
        {severityBadge ? (
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold tracking-wide whitespace-nowrap ${severityBadge.className}`}
          >
            {severityBadge.label}
          </span>
        ) : (
          children
        )}
      </td>
    );
  },
};

function extractPatchFromMarkdown(markdown: string | null): string | null {
  if (!markdown) return null;
  const codeBlocks = [...markdown.matchAll(/```[a-zA-Z0-9_-]*\n([\s\S]*?)```/g)];
  if (codeBlocks.length === 0) return null;
  return codeBlocks[codeBlocks.length - 1][1].trim();
}

function inferRiskLevel(markdown: string | null): RiskLevel {
  if (!markdown) return 'MEDIUM';

  const explicit = markdown.match(
    /nivel de riesgo[^:\n]*:\s*\*?\*?(CRITICAL|HIGH|MEDIUM|LOW|CR[IÍ]TIC[OA]|ALT[OA]|MEDI[OA]|BAJ[OA])/i,
  );
  const raw = explicit?.[1]?.toUpperCase();
  if (raw) {
    if (raw.startsWith('CRIT') || raw.startsWith('CRÍT')) return 'CRITICAL';
    if (raw.startsWith('HIGH') || raw.startsWith('ALT')) return 'HIGH';
    if (raw.startsWith('MED')) return 'MEDIUM';
    if (raw.startsWith('LOW') || raw.startsWith('BAJ')) return 'LOW';
  }

  const fallback = markdown.match(/\b(CRITICAL|HIGH|MEDIUM|LOW)\b/i);
  if (fallback) {
    return fallback[1].toUpperCase() as RiskLevel;
  }
  return 'MEDIUM';
}

export function SecurityReport({
  audit,
  onNewAudit,
  onRetryStarted,
}: SecurityReportProps) {
  const [copied, setCopied] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);

  const isFailed = audit.status === 'FAILED';
  const canRetryWithoutPayment = isFailed && Boolean(audit.paidAt);

  const extractedPatch = useMemo(
    () => (isFailed ? null : extractPatchFromMarkdown(audit.reportMarkdown)),
    [audit.reportMarkdown, isFailed],
  );
  const risk = useMemo(() => inferRiskLevel(audit.reportMarkdown), [audit.reportMarkdown]);
  const riskStyle = RISK_STYLES[risk];

  const handleRetryAnalysis = async () => {
    if (!canRetryWithoutPayment || retrying) return;
    setRetrying(true);
    setRetryError(null);
    try {
      const updated = await retryAudit(audit.id);
      onRetryStarted?.(updated);
    } catch (err) {
      setRetryError((err as Error).message || 'No se pudo reintentar el análisis.');
    } finally {
      setRetrying(false);
    }
  };

  const handleCopyPatch = async () => {
    if (!extractedPatch) return;
    try {
      await navigator.clipboard.writeText(extractedPatch);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = extractedPatch;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  if (isFailed) {
    return (
      <div className="rounded-2xl border border-rose-500/40 bg-cyber-900/95 p-6 sm:p-8 shadow-2xl shadow-black/40 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-400">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">El análisis falló al procesarse</h2>
              <p className="mt-1 text-xs text-slate-400">
                Modalidad:{' '}
                <strong className="text-slate-200">
                  {audit.scanType === 'URL' ? 'Inspección pasiva URL' : 'Código fuente'}
                </strong>{' '}
                · Cargo CoDi: <span className="font-mono text-slate-300">{audit.peyChargeId}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onNewAudit}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800/70 px-4 py-2.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 hover:text-white transition"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Nueva auditoría</span>
          </button>
        </div>

        <div className="rounded-xl border border-slate-800 bg-cyber-950/70 p-4 text-sm text-slate-300">
          {audit.reportMarkdown ||
            'Ocurrió un error temporal durante el escaneo pasivo o la generación del reporte con IA.'}
        </div>

        {canRetryWithoutPayment && (
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4">
            <p className="text-xs sm:text-sm text-emerald-100">
              Tu pago CoDi ya fue confirmado. Puedes relanzar el escaneo y el reporte de IA sin
              generar un nuevo cobro.
            </p>
            <button
              type="button"
              onClick={handleRetryAnalysis}
              disabled={retrying}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-xs sm:text-sm font-semibold text-slate-950 hover:bg-emerald-400 transition disabled:opacity-50 whitespace-nowrap"
            >
              {retrying ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Relanzando análisis...</span>
                </>
              ) : (
                <>
                  <RefreshCw className="h-4 w-4" />
                  <span>Reintentar análisis (Pago ya confirmado)</span>
                </>
              )}
            </button>
          </div>
        )}

        {retryError && (
          <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
            {retryError}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-slate-800 bg-cyber-900/90 p-6 shadow-2xl shadow-black/40">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
              {risk === 'LOW' ? (
                <ShieldCheck className="h-6 w-6" />
              ) : (
                <ShieldAlert className="h-6 w-6 text-amber-400" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-bold text-white">Reporte de Seguridad Completado</h2>
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold tracking-wide ${riskStyle.badge}`}
                >
                  {riskStyle.label}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-400">
                Modalidad:{' '}
                <strong className="text-slate-200">
                  {audit.scanType === 'URL' ? 'Inspección pasiva URL' : 'Código fuente'}
                </strong>{' '}
                · Cargo CoDi: <span className="font-mono text-slate-300">{audit.peyChargeId}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onNewAudit}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800/70 px-4 py-2.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 hover:text-white transition"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Nueva auditoría</span>
          </button>
        </div>

        {audit.rawHeaders && (
          <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-3 pt-5 border-t border-slate-800">
            <div className="rounded-xl bg-cyber-950/80 border border-slate-800/80 p-3">
              <span className="text-[11px] text-slate-400 flex items-center gap-1">
                <Globe className="h-3 w-3" /> Puntaje HTTP
              </span>
              <p className="mt-1 font-mono text-lg font-bold text-emerald-400">
                {audit.rawHeaders.securityScore}/100
              </p>
            </div>
            <div className="rounded-xl bg-cyber-950/80 border border-slate-800/80 p-3">
              <span className="text-[11px] text-slate-400">HTTPS</span>
              <p className="mt-1 font-mono text-sm font-semibold text-white">
                {audit.rawHeaders.httpsEnabled ? 'Activo' : 'No detectado'}
              </p>
            </div>
            <div className="rounded-xl bg-cyber-950/80 border border-slate-800/80 p-3">
              <span className="text-[11px] text-slate-400">HTTP Status</span>
              <p className="mt-1 font-mono text-sm font-semibold text-white">
                {audit.rawHeaders.statusCode || 'N/A'} ({audit.rawHeaders.responseTimeMs} ms)
              </p>
            </div>
            <div className="rounded-xl bg-cyber-950/80 border border-slate-800/80 p-3">
              <span className="text-[11px] text-slate-400">Cabeceras faltantes</span>
              <p className="mt-1 font-mono text-sm font-semibold text-amber-300">
                {audit.rawHeaders.missingHeaders.length}
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-slate-800 bg-cyber-900/90 p-6 sm:p-8 shadow-2xl shadow-black/40">
        <div className="markdown-report">
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={MARKDOWN_COMPONENTS}>
            {audit.reportMarkdown || 'No se generó contenido de reporte.'}
          </ReactMarkdown>
        </div>
      </div>

      {extractedPatch && (
        <div className="rounded-2xl border border-emerald-500/30 bg-cyber-900/95 overflow-hidden shadow-2xl shadow-black/40">
          <div className="flex items-center justify-between gap-4 border-b border-slate-800 bg-cyber-950/90 px-5 py-3.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
              <Terminal className="h-4 w-4" />
              <span>Parche defensivo listo para copiar</span>
            </div>

            <button
              type="button"
              onClick={handleCopyPatch}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 transition"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Parche copiado</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copiar parche</span>
                </>
              )}
            </button>
          </div>

          <pre className="overflow-x-auto p-5 font-mono text-xs sm:text-sm text-slate-200 leading-relaxed bg-cyber-950/60">
            <code>{extractedPatch}</code>
          </pre>
        </div>
      )}
    </div>
  );
}
