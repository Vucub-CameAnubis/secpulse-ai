import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AiService } from '../integrations/ai.service';
import { PeyService } from '../integrations/pey.service';
import { ScannerService } from '../integrations/scanner.service';
import { CreateAuditDto, ScanType } from './dto/create-audit.dto';
import { Audit, AuditStatus, RawHeadersSnapshot } from './entities/audit.entity';

@Injectable()
export class AuditsService {
  private readonly logger = new Logger(AuditsService.name);

  constructor(
    @InjectRepository(Audit)
    private readonly auditRepository: Repository<Audit>,
    private readonly configService: ConfigService,
    private readonly peyService: PeyService,
    private readonly scannerService: ScannerService,
    private readonly aiService: AiService,
  ) {}

  async createAudit(dto: CreateAuditDto): Promise<Audit> {
    const cleanedTarget = dto.targetInput.trim();

    if (dto.scanType === ScanType.URL) {
      this.scannerService.validatePublicUrl(cleanedTarget);
    }

    const amountMxn = Number(this.configService.get<string>('AUDIT_PRICE_MXN', '15.00'));

    const draft = this.auditRepository.create({
      scanType: dto.scanType,
      targetInput: cleanedTarget,
      legalConsent: dto.legalConsent,
      phoneNumber: dto.phoneNumber ?? null,
      status: AuditStatus.PENDING,
      amountMxn: amountMxn.toFixed(2),
    });

    const savedAudit = await this.auditRepository.save(draft);

    try {
      const chargeResult = await this.peyService.createCodiCharge({
        auditId: savedAudit.id,
        amountMxn,
        concept: `SecPulse AI ${dto.scanType === ScanType.URL ? 'Web' : 'Code'} Audit`,
        phoneNumber: dto.phoneNumber,
      });

      savedAudit.peyChargeId = chargeResult.chargeId;
      savedAudit.qrPayload = chargeResult.qrPayload;

      return await this.auditRepository.save(savedAudit);
    } catch (error) {
      savedAudit.status = AuditStatus.FAILED;
      await this.auditRepository.save(savedAudit);
      throw error;
    }
  }

  async getAuditById(id: string): Promise<Audit> {
    const audit = await this.auditRepository.findOne({ where: { id } });
    if (!audit) {
      throw new NotFoundException(`No se encontró la auditoría con id ${id}.`);
    }
    return audit;
  }

  async findByChargeIdOrAuditId(peyChargeId?: string, auditId?: string): Promise<Audit | null> {
    if (peyChargeId) {
      const byCharge = await this.auditRepository.findOne({ where: { peyChargeId } });
      if (byCharge) return byCharge;
    }
    if (auditId) {
      return this.auditRepository.findOne({ where: { id: auditId } });
    }
    return null;
  }

  async markPaidAndScheduleAnalysis(audit: Audit): Promise<void> {
    if (audit.status === AuditStatus.COMPLETED || audit.status === AuditStatus.PROCESSING) {
      this.logger.log(`Auditoría ${audit.id} ya se encuentra en estado ${audit.status}; omitiendo reprocesamiento.`);
      return;
    }

    audit.status = AuditStatus.PROCESSING;
    audit.paidAt = new Date();
    await this.auditRepository.save(audit);

    void this.runSecurityAnalysis(audit.id);
  }

  private async runSecurityAnalysis(auditId: string): Promise<void> {
    const audit = await this.auditRepository.findOne({ where: { id: auditId } });
    if (!audit) return;

    try {
      let rawHeaders: RawHeadersSnapshot | null = null;
      if (audit.scanType === ScanType.URL) {
        this.logger.log(`Ejecutando inspección pasiva de cabeceras para auditoría ${audit.id}`);
        rawHeaders = await this.scannerService.inspectHeaders(audit.targetInput);
      }

      this.logger.log(`Generando reporte de ciberseguridad con IA para auditoría ${audit.id}`);
      const reportMarkdown = await this.aiService.generateSecurityReport({
        scanType: audit.scanType,
        targetInput: audit.targetInput,
        rawHeaders,
      });

      audit.rawHeaders = rawHeaders;
      audit.reportMarkdown = reportMarkdown;
      audit.status = AuditStatus.COMPLETED;

      await this.auditRepository.save(audit);
      this.logger.log(`Auditoría ${audit.id} completada.`);
    } catch (error) {
      this.logger.error(`Error procesando auditoría ${audit.id}: ${(error as Error).message}`);
      audit.status = AuditStatus.FAILED;
      audit.reportMarkdown = `# Error en el análisis\n\nNo fue posible completar la auditoría: ${(error as Error).message}`;
      await this.auditRepository.save(audit);
    }
  }
}
