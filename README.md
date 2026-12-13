# SecPulse AI

Plataforma de auditoría defensiva de ciberseguridad bajo demanda con cobro por microtransacción **CoDi (vía Pey)**, análisis pasivo de cabeceras HTTP y generación de reportes y parches de remediación impulsados por IA.

## Arquitectura del Proyecto

```text
secpulse-ai/
├── docker-compose.yml          # Orquesta PostgreSQL, Backend (NestJS) y Frontend (Next.js)
├── .env.example                # Plantilla de variables (nunca subir .env real)
├── .gitignore                  # Ignora node_modules, .next, dist, .env
├── README.md                   # Instrucciones de prueba y declaración de terceros (Regla 10.1)
├── database/
│   └── init.sql                # Esquema SQL ejecutado automáticamente por Postgres
├── backend/                    # API REST en NestJS + TypeScript + TypeORM
└── frontend/                   # Interfaz en Next.js (App Router) + TypeScript + Tailwind CSS
```

### Flujo de 3 estados

1. **Captura (`AuditForm`)**: El usuario selecciona modalidad **Código** o **URL**, ingresa el objetivo y acepta el aviso legal de autorización.
2. **Cobro CoDi (`PaymentQrCard`)**: El backend crea la auditoría en PostgreSQL (`PENDING_PAYMENT`) y solicita un código QR CoDi mediante `PeyService`. El frontend renderiza el QR y consulta `GET /api/audits/:id` cada 2 segundos.
3. **Procesamiento y Reporte (`SecurityReport`)**: Al recibirse el webhook idempotente `POST /api/webhooks/pey`, el backend ejecuta inspección pasiva de cabeceras HTTP (si es URL) + análisis de seguridad con IA, guarda el reporte en Markdown y el parche sugerido, y cambia el estado a `COMPLETED`.

---

## Requisitos Previos

- [Docker](https://docs.docker.com/get-docker/) y Docker Compose v2+
- (Opcional para desarrollo sin Docker) Node.js 20+ y PostgreSQL 16

---

## Puesta en Marcha Rápida con Docker

1. **Configura variables de entorno**:
   ```bash
   cp .env.example .env
   ```
   > Por defecto, `PEY_MOCK_MODE=true`, `AI_MOCK_MODE=true` y `NEXT_PUBLIC_DEMO_MODE=true` permiten probar todo el flujo end-to-end localmente sin credenciales externas. Para entorno real, configura `PEY_API_KEY`, `PEY_WEBHOOK_SECRET`, `AI_API_KEY` y desactiva los modos mock.

2. **Construye y levanta los contenedores**:
   ```bash
   docker compose up --build
   ```

3. **Accede a los servicios**:
   - **Frontend (Next.js)**: http://localhost:3000
   - **Backend (NestJS API)**: http://localhost:4000/api
   - **Healthcheck Backend**: http://localhost:4000/api/health
   - **PostgreSQL**: `localhost:5432` (BD `secpulse_db`)

---

## Instrucciones de Prueba (End-to-End)

### Opción A: Desde la interfaz web
1. Abre http://localhost:3000.
2. Selecciona **Código** (pega un fragmento vulnerable, p. ej. una consulta SQL concatenada o uso de `eval`) o **URL** (p. ej. `https://example.com`).
3. Marca la casilla de autorización legal y haz clic en **Generar QR CoDi**.
4. En modo sandbox (`NEXT_PUBLIC_DEMO_MODE=true`), haz clic en **Simular pago CoDi (Sandbox)** o envía el webhook por `curl` (Opción B).
5. Observa la actualización automática por polling (cada 2s) y revisa el reporte en Markdown + botón **Copiar parche**.

### Opción B: Probando el API y la idempotencia del Webhook vía `curl`

1. **Crear una auditoría**:
   ```bash
   curl -X POST http://localhost:4000/api/audits \
     -H "Content-Type: application/json" \
     -d '{
       "scanType": "CODE",
       "targetInput": "const query = \"SELECT * FROM users WHERE id = \" + req.query.id; db.query(query);",
       "legalConsent": true
     }'
   ```
   Anota los campos `id` y `peyChargeId` de la respuesta.

2. **Simular confirmación de pago desde Pey (`POST /api/webhooks/pey`)**:
   ```bash
   curl -X POST http://localhost:4000/api/webhooks/pey \
     -H "Content-Type: application/json" \
     -d '{
       "eventId": "evt_demo_001",
       "eventType": "payment.completed",
       "peyChargeId": "<PEY_CHARGE_ID>",
       "status": "PAID"
     }'
   ```
   Si envías el mismo `eventId` una segunda vez, el backend responderá `200 OK` con `"idempotent": true` sin reprocesar la auditoría.

3. **Consultar estado y reporte**:
   ```bash
   curl http://localhost:4000/api/audits/<AUDIT_ID>
   ```

---

## Seguridad y Aviso Legal

- **Inspección estrictamente pasiva**: El módulo `ScannerService` únicamente lee cabeceras HTTP públicas y metadatos de transporte (sin fuzzing, escaneo de puertos ni explotación activa) e incluye validación anti-SSRF para bloquear direcciones privadas/loopback.
- **Autorización explícita**: Cada auditoría exige consentimiento legal verificado tanto en frontend como en backend (`consentAccepted: true`).
- **Manejo de secretos**: `.env` está excluido mediante `.gitignore`. Nunca almacenes llaves privadas o tokens reales en el código fuente.

---

## Declaración de Software y Servicios de Terceros (Regla 10.1)

Este proyecto integra y depende de las siguientes bibliotecas, frameworks y servicios externos:

| Componente | Uso en SecPulse AI | Licencia / Tipo |
| :--- | :--- | :--- |
| **NestJS** (`@nestjs/core`, `@nestjs/common`, `@nestjs/config`, `@nestjs/typeorm`) | Framework backend API REST y validación | MIT |
| **TypeORM** + **pg** (`node-postgres`) | ORM y driver de conexión a PostgreSQL | MIT |
| **class-validator** / **class-transformer** | Validación y transformación de DTOs | MIT |
| **PostgreSQL 16** | Base de datos relacional para auditorías e idempotencia | PostgreSQL License |
| **Next.js 14** + **React 18** | Framework frontend (App Router) y UI | MIT |
| **Tailwind CSS** | Framework de estilos utilitarios | MIT |
| **lucide-react** | Iconografía SVG para interfaz | ISC |
| **qrcode.react** | Renderizado de códigos QR CoDi en el navegador | ISC |
| **react-markdown** + **remark-gfm** | Renderizado seguro de reportes de seguridad en Markdown | MIT |
| **Pey CoDi API** (`https://api.pey.mx/codi/qr`) | Generación de cobros QR CoDi y notificaciones webhook | Servicio externo (requiere API key) |
| **Proveedor LLM compatible con OpenAI Chat Completions** | Análisis defensivo de seguridad y redacción de parches | Servicio externo (configurable por el usuario) |
| **Docker / Docker Compose** | Contenerización y orquestación de servicios | Apache-2.0 |
