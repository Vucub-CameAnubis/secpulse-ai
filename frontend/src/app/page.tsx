'use client';

import { useCallback, useEffect, useState } from 'react';
import { Shield, Lock, FileSearch, QrCode, FileCheck2, Loader2 } from 'lucide-react';
import { AuditForm } from '@/components/AuditForm';
import { PaymentQrCard } from '@/components/PaymentQrCard';
import { SecurityReport } from '@/components/SecurityReport';
import {
  createAudit,
  getAudit,
  type AuditResponse,
  type CreateAuditPayload,
} from '@/lib/api';

type FlowStep = 'INPUT' | 'PAYMENT' | 'REPORT';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function syncAuditQueryParam(auditId: string | null) {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (auditId) {
    url.searchParams.set('audit', auditId);
  } else {
    url.searchParams.delete('audit');
  }
  window.history.replaceState(null, '', url.toString());
}

export default function HomePage() {
  const [audit, setAudit] = useState<AuditResponse | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Al montar la página, recuperar automáticamente el estado si existe ?audit=<uuid>
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const auditId = new URLSearchParams(window.location.search).get('audit')?.trim();
    if (!auditId) return;

    if (!UUID_REGEX.test(auditId)) {
      syncAuditQueryParam(null);
      return;
    }

    let active = true;
    setIsRestoring(true);

    getAudit(auditId)
      .then((restored) => {
        if (!active) return;
        setAudit(restored);
        setSubmitError(null);
      })
      .catch((err) => {
        if (!active) return;
        syncAuditQueryParam(null);
        setSubmitError(
          (err as Error).message ||
            'No se pudo recuperar la auditoría previa desde la URL. Inicia una nueva.',
        );
      })
      .finally(() => {
        if (active) setIsRestoring(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const currentStep: FlowStep = !audit
    ? 'INPUT'
    : audit.status === 'COMPLETED'
      ? 'REPORT'
      : 'PAYMENT';

  const handleCreateAudit = async (payload: CreateAuditPayload) => {
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const created = await createAudit(payload);
      setAudit(created);
      syncAuditQueryParam(created.id);
    } catch (err) {
      setSubmitError(
        (err as Error).message ||
          'No se pudo iniciar la auditoría. Verifica la conexión con el backend.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStatusUpdate = useCallback((updated: AuditResponse) => {
    setAudit(updated);
  }, []);

  const handleReset = () => {
    setAudit(null);
    setSubmitError(null);
    syncAuditQueryParam(null);
  };

  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col px-4 py-10 sm:px-6 lg:px-8">
      {/* Header */}
      <header className="mb-8 text-center space-y-3">
        <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1 text-xs font-medium text-emerald-300">
          <Shield className="h-3.5 w-3.5" />
          <span>SecPulse AI · AppSec Defensivo bajo demanda</span>
        </div>

        <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">
          Auditoría de Ciberseguridad instantánea con{' '}
          <span className="text-emerald-400">CoDi</span>
        </h1>
        <p className="mx-auto max-w-2xl text-sm sm:text-base text-slate-400">
          Evalúa fragmentos de código fuente o inspecciona pasivamente las cabeceras HTTP de tu
          sitio web y recibe un reporte accionable con parche de remediación.
        </p>
      </header>

      {/* Indicador de flujo de 3 estados */}
      <nav aria-label="Progreso de auditoría" className="mb-8">
        <ol className="grid grid-cols-3 gap-2 sm:gap-4">
          {[
            { id: 'INPUT', label: '1. Objetivo', icon: FileSearch },
            { id: 'PAYMENT', label: '2. Pago CoDi', icon: QrCode },
            { id: 'REPORT', label: '3. Reporte IA', icon: FileCheck2 },
          ].map((step) => {
            const Icon = step.icon;
            const isActive = currentStep === step.id;
            const isCompleted =
              (step.id === 'INPUT' && currentStep !== 'INPUT') ||
              (step.id === 'PAYMENT' && currentStep === 'REPORT');

            return (
              <li
                key={step.id}
                className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs sm:text-sm font-medium transition ${
                  isActive
                    ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-300'
                    : isCompleted
                      ? 'border-slate-700 bg-cyber-900 text-slate-200'
                      : 'border-slate-800/80 bg-cyber-900/40 text-slate-500'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{step.label}</span>
              </li>
            );
          })}
        </ol>
      </nav>

      {/* Contenido según el estado actual */}
      <section className="flex-1">
        {isRestoring ? (
          <div className="rounded-2xl border border-slate-800 bg-cyber-900/90 p-12 text-center shadow-2xl shadow-black/40 flex flex-col items-center gap-3">
            <Loader2 className="h-8 w-8 animate-spin text-emerald-400" />
            <p className="text-sm font-medium text-slate-200">
              Recuperando el estado de tu auditoría...
            </p>
          </div>
        ) : (
          <>
            {currentStep === 'INPUT' && (
              <AuditForm
                onSubmit={handleCreateAudit}
                isSubmitting={isSubmitting}
                error={submitError}
              />
            )}

            {currentStep === 'PAYMENT' && audit && (
              <PaymentQrCard
                audit={audit}
                onStatusUpdate={handleStatusUpdate}
                onCancel={handleReset}
              />
            )}

            {currentStep === 'REPORT' && audit && (
              <SecurityReport audit={audit} onNewAudit={handleReset} />
            )}
          </>
        )}
      </section>

      {/* Aviso legal y privacidad */}
      <footer className="mt-12 rounded-2xl border border-slate-800/80 bg-cyber-900/50 p-5 text-xs text-slate-400 space-y-2">
        <div className="flex items-center gap-2 font-semibold text-slate-200">
          <Lock className="h-3.5 w-3.5 text-emerald-400" />
          <span>Aviso Legal, Uso Ético y Privacidad</span>
        </div>
        <p className="leading-relaxed">
          SecPulse AI realiza exclusivamente análisis estático defensivo de código e inspección
          pasiva de cabeceras HTTP públicas. No ejecuta escaneos intrusivos, fuerza bruta ni
          explotación activa. El usuario es el único responsable de contar con autorización expresa
          sobre el código o dominio evaluado.
        </p>
        <p className="leading-relaxed text-slate-500">
          Privacidad: no ingreses contraseñas reales, llaves privadas ni datos personales sensibles.
          Los pagos se gestionan mediante referencias CoDi a través de Pey sin almacenar datos
          bancarios ni tarjetas en SecPulse AI.
        </p>
      </footer>
    </main>
  );
}
