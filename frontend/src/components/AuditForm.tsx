'use client';

import { useState, FormEvent } from 'react';
import { Code2, Globe, ShieldAlert, ArrowRight, Loader2 } from 'lucide-react';
import type { AuditType, CreateAuditPayload } from '@/lib/api';

interface AuditFormProps {
  onSubmit: (payload: CreateAuditPayload) => Promise<void>;
  isSubmitting: boolean;
  error: string | null;
}

const SAMPLE_VULNERABLE_CODE = `// Ejemplo de endpoint Express con riesgos comunes
app.get('/api/user', async (req, res) => {
  const apiKey = "sk-live-demo-hardcoded-123456";
  const query = "SELECT * FROM users WHERE id = " + req.query.id;
  const rows = await db.query(query);
  res.send(rows);
});`;

export function AuditForm({ onSubmit, isSubmitting, error }: AuditFormProps) {
  const [type, setType] = useState<AuditType>('CODE');
  const [target, setTarget] = useState('');
  const [consentAccepted, setConsentAccepted] = useState(false);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!target.trim() || !consentAccepted || isSubmitting) return;

    await onSubmit({
      type,
      target: target.trim(),
      consentAccepted,
    });
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-2xl border border-slate-800 bg-cyber-900/90 p-6 sm:p-8 shadow-2xl shadow-black/40 space-y-6"
    >
      {/* Selector Código / URL */}
      <div>
        <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
          1. Selecciona el tipo de auditoría defensiva
        </label>
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => {
              setType('CODE');
              setTarget('');
            }}
            className={`flex items-center justify-center gap-2.5 rounded-xl border px-4 py-3.5 text-sm font-medium transition ${
              type === 'CODE'
                ? 'border-emerald-500/70 bg-emerald-500/10 text-emerald-300 shadow-inner shadow-emerald-500/10'
                : 'border-slate-800 bg-cyber-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
            }`}
          >
            <Code2 className="h-4 w-4" />
            <span>Código fuente</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setType('URL');
              setTarget('');
            }}
            className={`flex items-center justify-center gap-2.5 rounded-xl border px-4 py-3.5 text-sm font-medium transition ${
              type === 'URL'
                ? 'border-cyan-500/70 bg-cyan-500/10 text-cyan-300 shadow-inner shadow-cyan-500/10'
                : 'border-slate-800 bg-cyber-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
            }`}
          >
            <Globe className="h-4 w-4" />
            <span>URL (Cabeceras HTTP)</span>
          </button>
        </div>
      </div>

      {/* Campo objetivo */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <label
            htmlFor="audit-target"
            className="text-xs font-semibold uppercase tracking-wider text-slate-400"
          >
            {type === 'CODE'
              ? '2. Pega el fragmento de código a auditar'
              : '2. Ingresa la URL pública para inspección pasiva'}
          </label>
          {type === 'CODE' && (
            <button
              type="button"
              onClick={() => setTarget(SAMPLE_VULNERABLE_CODE)}
              className="text-xs text-emerald-400 hover:text-emerald-300 underline underline-offset-2"
            >
              Cargar ejemplo de prueba
            </button>
          )}
        </div>

        {type === 'CODE' ? (
          <textarea
            id="audit-target"
            rows={8}
            required
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder="Pega aquí tu código TypeScript, JavaScript, Python, SQL, Dockerfile, etc. (máx. 20,000 caracteres)"
            className="w-full rounded-xl border border-slate-800 bg-cyber-950 p-4 font-mono text-xs sm:text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-500/70 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
          />
        ) : (
          <input
            id="audit-target"
            type="url"
            required
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder="https://tu-dominio.com"
            className="w-full rounded-xl border border-slate-800 bg-cyber-950 px-4 py-3.5 font-mono text-sm text-slate-100 placeholder:text-slate-600 focus:border-cyan-500/70 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
          />
        )}
        <p className="mt-2 text-xs text-slate-500">
          {type === 'CODE'
            ? 'Recomendación: omite contraseñas o llaves productivas reales antes de enviar el fragmento.'
            : 'Inspección estrictamente pasiva de cabeceras HTTP/TLS públicas (sin pruebas intrusivas ni escaneo de puertos).'}
        </p>
      </div>

      {/* Checkbox legal */}
      <label className="flex items-start gap-3 rounded-xl border border-slate-800/80 bg-cyber-950/70 p-4 cursor-pointer hover:border-slate-700 transition">
        <input
          type="checkbox"
          required
          checked={consentAccepted}
          onChange={(e) => setConsentAccepted(e.target.checked)}
          className="mt-1 h-4 w-4 rounded border-slate-700 bg-slate-900 text-emerald-500 focus:ring-emerald-500/40"
        />
        <span className="text-xs sm:text-sm text-slate-300 leading-relaxed">
          <strong className="text-white">Declaración de autorización legal:</strong> Confirmo que soy
          propietario del código o dominio indicado, o que cuento con autorización explícita para
          realizar este análisis defensivo y pasivo. Entiendo que los resultados son orientativos.
        </span>
      </label>

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-sm text-rose-200">
          <ShieldAlert className="h-5 w-5 shrink-0 text-rose-400 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pt-2 border-t border-slate-800/80">
        <div className="text-xs text-slate-400">
          Microcobro único vía <span className="font-semibold text-emerald-400">CoDi (Pey)</span> ·{' '}
          <span className="font-mono text-slate-200">$15.00 MXN</span>
        </div>

        <button
          type="submit"
          disabled={!target.trim() || !consentAccepted || isSubmitting}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-6 py-3 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Generando QR CoDi...</span>
            </>
          ) : (
            <>
              <span>Generar QR CoDi</span>
              <ArrowRight className="h-4 w-4" />
            </>
          )}
        </button>
      </div>
    </form>
  );
}
