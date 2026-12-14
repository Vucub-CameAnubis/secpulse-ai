export type ScanType = 'CODE' | 'URL';

export type AuditStatus = 'PENDING' | 'PAID' | 'PROCESSING' | 'COMPLETED' | 'FAILED';

export interface RawHeadersSnapshot {
  requestedUrl: string;
  finalUrl: string;
  httpsEnabled: boolean;
  statusCode: number;
  responseTimeMs: number;
  securityScore: number;
  presentHeaders: Record<string, string>;
  missingHeaders: string[];
  disclosureHeaders: Record<string, string>;
  cookieWarnings: string[];
  notes: string[];
}

export interface AuditResponse {
  id: string;
  scanType: ScanType;
  targetInput: string;
  legalConsent: boolean;
  phoneNumber: string | null;
  amountMxn: string;
  peyChargeId: string | null;
  qrPayload: string | null;
  status: AuditStatus;
  rawHeaders: RawHeadersSnapshot | null;
  reportMarkdown: string | null;
  createdAt: string;
  paidAt: string | null;
}

export interface CreateAuditPayload {
  scanType: ScanType;
  targetInput: string;
  legalConsent: boolean;
  phoneNumber?: string;
}

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '') || '/api';

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { message?: string | string[] };
    if (Array.isArray(data.message)) {
      return data.message.join(' ');
    }
    if (typeof data.message === 'string') {
      return data.message;
    }
  } catch {
    // fallback silencioso
  }
  return `Error del servidor (${response.status}).`;
}

export async function createAudit(payload: CreateAuditPayload): Promise<AuditResponse> {
  const response = await fetch(`${API_BASE_URL}/audits`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  return (await response.json()) as AuditResponse;
}

export async function getAudit(id: string): Promise<AuditResponse> {
  const response = await fetch(`${API_BASE_URL}/audits/${encodeURIComponent(id)}`, {
    method: 'GET',
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  return (await response.json()) as AuditResponse;
}

export async function sendAuditPush(
  auditId: string,
  phoneNumber: string,
): Promise<AuditResponse> {
  const response = await fetch(`${API_BASE_URL}/audits/${encodeURIComponent(auditId)}/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phoneNumber }),
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  return (await response.json()) as AuditResponse;
}

export async function retryAudit(auditId: string): Promise<AuditResponse> {
  const response = await fetch(`${API_BASE_URL}/audits/${encodeURIComponent(auditId)}/retry`, {
    method: 'POST',
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  return (await response.json()) as AuditResponse;
}

export async function simulatePeyPaymentWebhook(params: {
  auditId: string;
  peyChargeId: string;
}): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/webhooks/pey`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eventId: `evt_demo_${params.peyChargeId}`,
      eventType: 'payment.completed',
      peyChargeId: params.peyChargeId,
      auditId: params.auditId,
      status: 'PAID',
    }),
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
}
