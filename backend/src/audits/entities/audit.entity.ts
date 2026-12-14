import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { ScanType } from '../dto/create-audit.dto';

export enum AuditStatus {
  PENDING = 'PENDING',
  PAID = 'PAID',
  PROCESSING = 'PROCESSING',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
}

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

@Entity({ name: 'audits' })
export class Audit {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'scan_type', type: 'varchar', length: 16 })
  scanType: ScanType;

  @Column({ name: 'target_input', type: 'text' })
  targetInput: string;

  @Column({ name: 'legal_consent', type: 'boolean', default: false })
  legalConsent: boolean;

  @Column({ name: 'phone_number', type: 'varchar', length: 15, nullable: true })
  phoneNumber: string | null;

  @Column({ name: 'amount_mxn', type: 'numeric', precision: 10, scale: 2, default: '15.00' })
  amountMxn: string;

  @Column({ name: 'pey_charge_id', type: 'varchar', length: 128, nullable: true, unique: true })
  peyChargeId: string | null;

  @Column({ name: 'qr_payload', type: 'text', nullable: true })
  qrPayload: string | null;

  @Column({ type: 'varchar', length: 24, default: AuditStatus.PENDING })
  status: AuditStatus;

  @Column({ name: 'raw_headers', type: 'jsonb', nullable: true })
  rawHeaders: RawHeadersSnapshot | null;

  @Column({ name: 'report_markdown', type: 'text', nullable: true })
  reportMarkdown: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'paid_at', type: 'timestamptz', nullable: true })
  paidAt: Date | null;
}
