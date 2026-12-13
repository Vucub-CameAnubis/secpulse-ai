import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { AuditType } from '../dto/create-audit.dto';

export enum AuditStatus {
  PENDING_PAYMENT = 'PENDING_PAYMENT',
  PROCESSING = 'PROCESSING',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
}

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

@Entity({ name: 'audits' })
export class Audit {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 16 })
  type: AuditType;

  @Column({ type: 'text' })
  target: string;

  @Column({ name: 'consent_accepted', type: 'boolean', default: false })
  consentAccepted: boolean;

  @Column({ type: 'varchar', length: 24, default: AuditStatus.PENDING_PAYMENT })
  status: AuditStatus;

  @Column({ name: 'amount_mxn', type: 'numeric', precision: 10, scale: 2, default: '15.00' })
  amountMxn: string;

  @Column({ name: 'pey_reference', type: 'varchar', length: 128, nullable: true, unique: true })
  peyReference: string | null;

  @Column({ name: 'qr_data', type: 'text', nullable: true })
  qrData: string | null;

  @Column({ name: 'scan_findings', type: 'jsonb', nullable: true })
  scanFindings: ScanFindings | null;

  @Column({ name: 'report_markdown', type: 'text', nullable: true })
  reportMarkdown: string | null;

  @Column({ name: 'remediation_patch', type: 'text', nullable: true })
  remediationPatch: string | null;

  @Column({ name: 'risk_level', type: 'varchar', length: 16, nullable: true })
  riskLevel: RiskLevel | null;

  @Column({ name: 'error_message', type: 'text', nullable: true })
  errorMessage: string | null;

  @Column({ name: 'paid_at', type: 'timestamptz', nullable: true })
  paidAt: Date | null;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
