'use client';

import { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Loader2,
  QrCode,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  ArrowLeft,
} from 'lucide-react';
import {
  getAudit,
  simulatePeyPaymentWebhook,
  type AuditResponse,
} from '@/lib/api';

interface PaymentQrCardProps {
  audit: AuditResponse;
  onStatusUpdate: (updated: AuditResponse) => void;
  onCancel: () => void;
}

const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE !== 'false';

export function PaymentQrCard({
  audit,
  onStatusUpdate,
  onCancel,
}: PaymentQrCardProps) {
  const [pollError, setPollError] = useState<string | null>(null);
  const [simulating, setSimulating] = useState(false);

  // Polling cada 2 segundos hasta que la auditoría pase a COMPLETED o FAILED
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

  const handleSimulatePayment = async () => {
    if (!audit.peyReference || simulating) return;
    setSimulating(true);
    setPollError(null);
    try {
      await simulatePeyPaymentWebhook({
        auditId: audit.id,
        reference: audit.peyReference,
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
                : 'Escanea tu código QR CoDi'}
            </h2>
            <p className="text-xs text-slate-400">
              Referencia: <span className="font-mono text-slate-200">{audit.peyReference || audit.id}</span>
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
                Ejecutando {audit.type === 'URL' ? 'inspección pasiva de cabeceras HTTP y ' : ''}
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
              {audit.errorMessage || 'No fue posible completar el análisis de seguridad.'}
            </p>
          </div>
        ) : (
          <>
            <div className="rounded-2xl bg-white p-4 shadow-xl shadow-emerald-500/10">
              <QRCodeSVG
                value={audit.qrData || audit.peyReference || audit.id}
                size={220}
                level="M"
                includeMargin={false}
              />
            </div>

            <div className="space-y-2 max-w-md">
              <p className="text-sm text-slate-300">
                Abre tu app bancaria en México, selecciona <strong className="text-white">CoDi → Pagar</strong> y escanea este código.
              </p>
              <div className="inline-flex items-center gap-2 rounded-full border border-slate-800 bg-cyber-950 px-3.5 py-1.5 text-xs text-slate-400">
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                <span>Verificando confirmación de pago automáticamente cada 2s...</span>
              </div>
            </div>

            {DEMO_MODE && audit.peyReference && (
              <div className="w-full max-w-md rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-4 space-y-2.5">
                <p className="text-xs text-cyan-200">
                  <strong>Modo Sandbox / Desarrollo activo:</strong> puedes simular la notificación
                  del webhook <code className="font-mono">POST /api/webhooks/pey</code> sin realizar un pago bancario real.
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
