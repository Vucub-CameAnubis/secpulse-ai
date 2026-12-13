-- ============================================================================
-- SecPulse AI - Esquema inicial de PostgreSQL
-- Ejecutado automáticamente por el contenedor oficial de postgres al iniciar
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Tabla principal de auditorías de seguridad
CREATE TABLE IF NOT EXISTS audits (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    type VARCHAR(16) NOT NULL CHECK (type IN ('CODE', 'URL')),
    target TEXT NOT NULL,
    consent_accepted BOOLEAN NOT NULL DEFAULT FALSE,
    status VARCHAR(24) NOT NULL DEFAULT 'PENDING_PAYMENT'
        CHECK (status IN ('PENDING_PAYMENT', 'PROCESSING', 'COMPLETED', 'FAILED')),
    amount_mxn NUMERIC(10, 2) NOT NULL DEFAULT 15.00,
    pey_reference VARCHAR(128) UNIQUE,
    qr_data TEXT,
    scan_findings JSONB,
    report_markdown TEXT,
    remediation_patch TEXT,
    risk_level VARCHAR(16)
        CHECK (risk_level IS NULL OR risk_level IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    error_message TEXT,
    paid_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Registro de eventos de webhooks para garantizar idempotencia
CREATE TABLE IF NOT EXISTS webhook_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id VARCHAR(128) NOT NULL UNIQUE,
    provider VARCHAR(32) NOT NULL DEFAULT 'pey',
    event_type VARCHAR(64) NOT NULL DEFAULT 'payment.completed',
    audit_id UUID REFERENCES audits(id) ON DELETE SET NULL,
    payload JSONB NOT NULL,
    processed BOOLEAN NOT NULL DEFAULT FALSE,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Índices para consultas frecuentes y polling rápido
CREATE INDEX IF NOT EXISTS idx_audits_status ON audits(status);
CREATE INDEX IF NOT EXISTS idx_audits_pey_reference ON audits(pey_reference);
CREATE INDEX IF NOT EXISTS idx_webhook_events_event_id ON webhook_events(event_id);
CREATE INDEX IF NOT EXISTS idx_webhook_events_audit_id ON webhook_events(audit_id);

-- Trigger para mantener actualizado updated_at
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audits_updated_at ON audits;
CREATE TRIGGER trg_audits_updated_at
    BEFORE UPDATE ON audits
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at();
