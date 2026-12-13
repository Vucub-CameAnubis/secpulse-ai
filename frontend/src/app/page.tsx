'use client';

import { useCallback, useState } from 'react';
import { Shield, Lock, FileSearch, QrCode, FileCheck2 } from 'lucide-react';
import { AuditForm } from '@/components/AuditForm';
import { PaymentQrCard } from '@/components/PaymentQrCard';
import { SecurityReport } from '@/components/SecurityReport';
import {
  createAudit,
  type AuditResponse,
  type CreateAuditPayload,
} from '@/lib/api';

type FlowStep = 'INPUT' | 'PAYMENT' | 'REPORT';

export default function HomePage() {
  const [audit, setAudit] = useState<AuditResponse | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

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
    } catch (err) {
      setSubmitError(
        (err as Error).message || 'No se pudo iniciar la auditoría. Verifica la conexión con el backend.',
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
