import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AiService } from '../integrations/ai.service';
import { PeyService } from '../integrations/pey.service';
import { ScannerService } from '../integrations/scanner.service';
import { AuditType, CreateAuditDto } from './dto/create-audit.dto';
import { Audit, AuditStatus, ScanFindings } from './entities/audit.entity';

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
    const cleanedTarget = dto.target.trim();

    if (dto.type === AuditType.URL) {
      // Validamos el formato y política anti-SSRF antes de generar un cobro
      this.scannerService.validatePublicUrl(cleanedTarget);
    }

    const amountMxn = Number(this.configService.get<string>('AUDIT_PRICE_MXN', '15.00'));

    const draft = this.auditRepository.create({
      type: dto.type,
      target: cleanedTarget,
      consentAccepted: dto.consentAccepted,
      status: AuditStatus.PENDING_PAYMENT,
      amountMxn: amountMxn.toFixed(2),
    });

    const savedAudit = await this.auditRepository.save(draft);

    const qrResult = await this.peyService.createCodiQr({
      auditId: savedAudit.id,
      amountMxn,
      concept: `SecPulse AI ${dto.type === AuditType.URL ? 'Web' : 'Code'} Audit`,
    });

    savedAudit.peyReference = qrResult.reference;
    savedAudit.qrData = qrResult.qrData;

    return this.auditRepository.save(savedAudit);
  }

  async getAuditById(id: string): Promise<Audit> {
    const audit = await this.auditRepository.findOne({ where: { id } });
    if (!audit) {
      throw new NotFoundException(`No se encontró la auditoría con id ${id}.`);
    }
    return audit;
  }

  async findByReferenceOrId(reference?: string, auditId?: string): Promise<Audit | null> {
    if (reference) {
      const byRef = await this.auditRepository.findOne({ where: { peyReference: reference } });
      if (byRef) return byRef;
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
    audit.errorMessage = null;
    await this.auditRepository.save(audit);

    // Ejecutamos el análisis de manera asíncrona para responder rápido al webhook de Pey
    void this.runSecurityAnalysis(audit.id);
  }

  private async runSecurityAnalysis(auditId: string): Promise<void> {
    const audit = await this.auditRepository.findOne({ where: { id: auditId } });
    if (!audit) return;

    try {
      let scanFindings: ScanFindings | null = null;
      if (audit.type === AuditType.URL) {
        this.logger.log(`Ejecutando inspección pasiva de cabeceras para auditoría ${audit.id}`);
        scanFindings = await this.scannerService.inspectHeaders(audit.target);
      }

      this.logger.log(`Generando reporte de ciberseguridad con IA para auditoría ${audit.id}`);
      const analysis = await this.aiService.generateSecurityReport({
        type: audit.type,
        target: audit.target,
        scanFindings,
      });

      audit.scanFindings = scanFindings;
      audit.riskLevel = analysis.riskLevel;
      audit.reportMarkdown = analysis.reportMarkdown;
      audit.remediationPatch = analysis.remediationPatch;
      audit.status = AuditStatus.COMPLETED;
      audit.completedAt = new Date();
      audit.errorMessage = null;

      await this.auditRepository.save(audit);
      this.logger.log(`Auditoría ${audit.id} completada (riesgo: ${analysis.riskLevel}).`);
    } catch (error) {
      this.logger.error(`Error procesando auditoría ${audit.id}: ${(error as Error).message}`);
      audit.status = AuditStatus.FAILED;
      audit.errorMessage = (error as Error).message || 'Error interno durante el análisis de seguridad.';
      await this.auditRepository.save(audit);
    }
  }
}
