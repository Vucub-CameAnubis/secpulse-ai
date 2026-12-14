'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Loader2,
  QrCode,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  ArrowLeft,
  Smartphone,
  Copy,
  Check,
  Send,
} from 'lucide-react';
import {
  getAudit,
  sendAuditPush,
  simulatePeyPaymentWebhook,
  type AuditResponse,
} from '@/lib/api';

interface PaymentQrCardProps {
  audit: AuditResponse;
  onStatusUpdate: (updated: AuditResponse) => void;
  onCancel: () => void;
}

const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE !== 'false';

function normalizeCodiPayload(rawPayload: string | null): string {
  if (!rawPayload) return '';
  const trimmed = rawPayload.trim();
  if (trimmed.startsWith('{') && trimmed.includes('"qrString"')) {
    try {
      const parsed = JSON.parse(trimmed) as { qrString?: unknown };
      if (typeof parsed.qrString === 'string' && parsed.qrString.trim().length > 0) {
        return parsed.qrString.trim();
      }
    } catch {
      // mantener valor original
    }
  }
  return trimmed;
}

function isDirectPaymentLink(value: string): boolean {
  return /^(https?:\/\/|codi:\/\/)/i.test(value.trim());
}

function formatMaskedMxPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return `+52 ${phone}`;
  return `+52 •••• ${digits.slice(-4)}`;
}

export function PaymentQrCard({
  audit,
  onStatusUpdate,
  onCancel,
}: PaymentQrCardProps) {
  const [pollError, setPollError] = useState<string | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [copiedCodi, setCopiedCodi] = useState(false);

  const [phoneInput, setPhoneInput] = useState(audit.phoneNumber || '');
  const [sendingPush, setSendingPush] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);

  const codiPayload = useMemo(
    () => normalizeCodiPayload(audit.qrPayload) || audit.peyChargeId || audit.id,
    [audit.qrPayload, audit.peyChargeId, audit.id],
  );
  const hasPaymentUrl = useMemo(() => isDirectPaymentLink(codiPayload), [codiPayload]);

  useEffect(() => {
    if (audit.status === 'COMPLETED' || audit.status === 'FAILED') {
      return;
    }

    let active = true;

    const poll = async () => {
      try {
        const latest = await getAudit(audit.id);
        if (!active) return;
        setPollError(null);
        onStatusUpdate(latest);
      } catch (err) {
        if (!active) return;
        setPollError((err as Error).message || 'Error consultando estado de la auditoría.');
      }
    };

    const intervalId = setInterval(() => {
      void poll();
    }, 2000);

    return () => {
      active = false;
      clearInterval(intervalId);
    };
  }, [audit.id, audit.status, onStatusUpdate]);

  const handleSendPush = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const digits = phoneInput.replace(/\D/g, '');
    if (digits.length !== 10 || sendingPush) {
      setPushError('Ingresa un número celular válido de 10 dígitos.');
      return;
    }

    setSendingPush(true);
    setPushError(null);
    try {
      const updated = await sendAuditPush(audit.id, digits);
      onStatusUpdate(updated);
    } catch (err) {
      setPushError((err as Error).message || 'No se pudo enviar la notificación push CoDi.');
    } finally {
      setSendingPush(false);
    }
  };

  const handleCopyCodi = async () => {
    if (!codiPayload) return;

    if (hasPaymentUrl) {
      window.open(codiPayload, '_blank', 'noopener,noreferrer');
    }

    try {
      await navigator.clipboard.writeText(codiPayload);
      setCopiedCodi(true);
      setTimeout(() => setCopiedCodi(false), 3000);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = codiPayload;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopiedCodi(true);
      setTimeout(() => setCopiedCodi(false), 3000);
    }
  };

  const handleSimulatePayment = async () => {
    if (!audit.peyChargeId || simulating) return;
    setSimulating(true);
    setPollError(null);
    try {
      await simulatePeyPaymentWebhook({
        auditId: audit.id,
        peyChargeId: audit.peyChargeId,
      });
      const latest = await getAudit(audit.id);
      onStatusUpdate(latest);
    } catch (err) {
      setPollError((err as Error).message);
    } finally {
      setSimulating(false);
    }
  };

  const isProcessing = audit.status === 'PROCESSING';
  const isFailed = audit.status === 'FAILED';
  const phoneReady = /^\d{10}$/.test(phoneInput);

  return (
    <div className="rounded-2xl border border-slate-800 bg-cyber-900/90 p-6 sm:p-8 shadow-2xl shadow-black/40">
      <div className="flex items-center justify-between gap-4 pb-5 border-b border-slate-800">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
            <QrCode className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-white">
              {isProcessing
                ? 'Pago confirmado — Analizando seguridad'
                : 'Paga con CoDi para iniciar tu auditoría'}
            </h2>
            <p className="text-xs text-slate-400">
              Cargo Pey:{' '}
              <span className="font-mono text-slate-200">{audit.peyChargeId || audit.id}</span>
            </p>
          </div>
        </div>

        <div className="text-right">
          <span className="block text-xs text-slate-400">Importe</span>
          <span className="font-mono text-lg font-bold text-emerald-400">
            ${Number(audit.amountMxn).toFixed(2)} MXN
          </span>
        </div>
      </div>

      <div className="py-8 flex flex-col items-center text-center space-y-6">
        {isProcessing ? (
          <div className="flex flex-col items-center space-y-4 py-6">
            <div className="relative flex h-20 w-20 items-center justify-center rounded-full bg-emerald-500/10 border border-emerald-500/40">
              <Loader2 className="h-10 w-10 animate-spin text-emerald-400" />
            </div>
            <div className="space-y-1 max-w-md">
              <p className="text-base font-medium text-white flex items-center justify-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                Pago CoDi verificado correctamente
              </p>
              <p className="text-sm text-slate-400">
                Ejecutando {audit.scanType === 'URL' ? 'inspección pasiva de cabeceras HTTP y ' : ''}
                análisis defensivo con IA. Esto toma solo unos segundos...
              </p>
            </div>
          </div>
        ) : isFailed ? (
          <div className="flex flex-col items-center space-y-3 py-6 max-w-md">
            <AlertTriangle className="h-12 w-12 text-rose-400" />
            <p className="text-base font-semibold text-rose-200">
              Ocurrió un problema durante el análisis
            </p>
            <p className="text-sm text-slate-400">
              {audit.reportMarkdown || 'No fue posible completar el análisis de seguridad.'}
            </p>
          </div>
        ) : (
          <>
            {/* Código QR CoDi */}
            <div className="rounded-2xl bg-white p-4 shadow-xl shadow-emerald-500/10">
              <QRCodeSVG value={codiPayload} size={220} level="M" includeMargin={false} />
            </div>

            <p className="text-sm text-slate-300 max-w-md">
              Escanea este QR desde tu app bancaria en México (<strong className="text-white">CoDi → Pagar</strong>),
              o solicita una notificación push directo a tu celular:
            </p>

            {/* Sección compacta de Notificación Push CoDi + Copiar código CoDi */}
            <div className="w-full max-w-md rounded-xl border border-slate-800 bg-cyber-950/80 p-4 text-left space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-cyan-300">
                  <Smartphone className="h-3.5 w-3.5" />
                  Notificación Push CoDi
                </span>
                {phoneInput.length > 0 && (
                  <span
                    className={`font-mono text-[11px] ${
                      phoneReady ? 'text-emerald-400' : 'text-slate-500'
                    }`}
                  >
                    {phoneInput.length}/10
                  </span>
                )}
              </div>

              <form onSubmit={handleSendPush} className="flex flex-col sm:flex-row gap-2">
                <input
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  maxLength={10}
                  value={phoneInput}
                  onChange={(e) => {
                    setPhoneInput(e.target.value.replace(/\D/g, '').slice(0, 10));
                    if (pushError) setPushError(null);
                  }}
                  placeholder="Celular a 10 dígitos (ej. 5512345678)"
                  className="flex-1 rounded-lg border border-slate-800 bg-cyber-900 px-3 py-2 font-mono text-xs sm:text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500/70 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
                />
                <button
                  type="submit"
                  disabled={!phoneReady || sendingPush}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 transition disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
                >
                  {sendingPush ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Enviando...</span>
                    </>
                  ) : (
                    <>
                      <Send className="h-3.5 w-3.5" />
                      <span>Enviar Push a mi banco</span>
                    </>
                  )}
                </button>
              </form>

              {audit.phoneNumber && (
                <div className="flex items-start gap-2.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-100">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400 mt-0.5" />
                  <span>
                    Notificación push enviada al{' '}
                    <strong className="font-mono text-emerald-300">
                      {formatMaskedMxPhone(audit.phoneNumber)}
                    </strong>{' '}
                    — Autoriza en tu app bancaria.
                  </span>
                </div>
              )}

              {pushError && (
                <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
                  {pushError}
                </p>
              )}

              <div className="pt-2 border-t border-slate-800/80">
                <button
                  type="button"
                  onClick={handleCopyCodi}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700/80 bg-slate-900/70 px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-emerald-500/40 hover:bg-slate-800/80 hover:text-white transition"
                >
                  {copiedCodi ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span className="text-emerald-300">
                        Código CoDi copiado — pégalo en tu app bancaria
                      </span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 text-slate-400" />
                      <span>Copiar código CoDi</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Indicador de espera / polling */}
            <div className="inline-flex items-center gap-2 rounded-full border border-slate-800 bg-cyber-950 px-3.5 py-1.5 text-xs text-slate-400">
              <RefreshCw className="h-3.5 w-3.5 animate-spin text-emerald-400" />
              <span>Verificando confirmación de pago automáticamente cada 2s...</span>
            </div>

            {DEMO_MODE && audit.peyChargeId && (
              <div className="w-full max-w-md rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-4 space-y-2.5">
                <p className="text-xs text-cyan-200">
                  <strong>Modo Sandbox / Desarrollo activo:</strong> puedes simular la notificación
                  del webhook <code className="font-mono">POST /api/webhooks/pey</code> sin realizar
                  un pago bancario real.
                </p>
                <button
                  type="button"
                  onClick={handleSimulatePayment}
                  disabled={simulating}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-500/20 border border-cyan-400/40 px-4 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/30 transition disabled:opacity-50"
                >
                  {simulating ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Enviando webhook de pago...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Simular pago CoDi (Sandbox)</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </>
        )}

        {pollError && (
          <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
            {pollError}
          </p>
        )}
      </div>

      <div className="flex items-center justify-between pt-4 border-t border-slate-800">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-white transition"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Cancelar y volver al formulario</span>
        </button>
        <span className="font-mono text-[11px] text-slate-500">ID: {audit.id}</span>
      </div>
    </div>
  );
}
