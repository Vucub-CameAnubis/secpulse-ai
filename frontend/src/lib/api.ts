export type AuditType = 'CODE' | 'URL';

export type AuditStatus = 'PENDING_PAYMENT' | 'PROCESSING' | 'COMPLETED' | 'FAILED';

export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface ScanFindings {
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
  type: AuditType;
  target: string;
  consentAccepted: boolean;
  status: AuditStatus;
  amountMxn: string;
  peyReference: string | null;
  qrData: string | null;
  scanFindings: ScanFindings | null;
  reportMarkdown: string | null;
  remediationPatch: string | null;
  riskLevel: RiskLevel | null;
  errorMessage: string | null;
  paidAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAuditPayload {
  type: AuditType;
  target: string;
  consentAccepted: boolean;
}

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '') || 'http://localhost:4000/api';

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

export async function simulatePeyPaymentWebhook(params: {
  auditId: string;
  reference: string;
}): Promise<void> {
  const response = await fetch(`${API_BASE_URL}/webhooks/pey`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eventId: `demo_${params.reference}`,
      eventType: 'payment.completed',
      reference: params.reference,
      auditId: params.auditId,
      status: 'PAID',
    }),
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
}
