-- ============================================================================
-- SecPulse AI - Esquema inicial de PostgreSQL 16
-- Ejecutado automáticamente por el contenedor oficial de postgres al iniciar
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Tabla principal de auditorías de seguridad
CREATE TABLE IF NOT EXISTS audits (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scan_type VARCHAR(16) NOT NULL CHECK (scan_type IN ('CODE', 'URL')),
    target_input TEXT NOT NULL,
    legal_consent BOOLEAN NOT NULL DEFAULT FALSE,
    phone_number VARCHAR(15),
    amount_mxn NUMERIC(10, 2) NOT NULL DEFAULT 15.00,
    pey_charge_id VARCHAR(128) UNIQUE,
    qr_payload TEXT,
    status VARCHAR(24) NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'PAID', 'PROCESSING', 'COMPLETED', 'FAILED')),
    raw_headers JSONB,
    report_markdown TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    paid_at TIMESTAMPTZ
);

-- Registro de eventos de webhooks para garantizar idempotencia
CREATE TABLE IF NOT EXISTS webhook_events (
    event_id VARCHAR(128) PRIMARY KEY,
    pey_charge_id VARCHAR(128),
    event_type VARCHAR(64) NOT NULL DEFAULT 'payment.completed',
    raw_payload JSONB NOT NULL,
    processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Índices para consultas frecuentes, webhooks y polling
CREATE INDEX IF NOT EXISTS idx_audits_status ON audits(status);
CREATE INDEX IF NOT EXISTS idx_audits_pey_charge_id ON audits(pey_charge_id);
CREATE INDEX IF NOT EXISTS idx_webhook_events_pey_charge_id ON webhook_events(pey_charge_id);
