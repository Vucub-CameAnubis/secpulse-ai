import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AiService } from '../integrations/ai.service';
import { PeyService } from '../integrations/pey.service';
import { ScannerService } from '../integrations/scanner.service';
import { CreateAuditDto, ScanType, SendPushDto } from './dto/create-audit.dto';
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

  async sendPushNotification(id: string, dto: SendPushDto): Promise<Audit> {
    const audit = await this.getAuditById(id);

    if (audit.status !== AuditStatus.PENDING) {
      throw new BadRequestException(
        `No se puede enviar notificación push porque la auditoría ya está en estado ${audit.status}.`,
      );
    }

    const amountMxn = Number(audit.amountMxn);
    const chargeResult = await this.peyService.createCodiCharge({
      auditId: audit.id,
      amountMxn,
      concept: `SecPulse AI ${audit.scanType === ScanType.URL ? 'Web' : 'Code'} Audit`,
      phoneNumber: dto.phoneNumber,
    });

    audit.phoneNumber = dto.phoneNumber;
    audit.peyChargeId = chargeResult.chargeId;

    // Conserva el QR escaneable previo si /codi/pn solo devolvió metadatos sin qrString/URL
    const hasUsableQrOrLink =
      chargeResult.qrPayload.includes('"TYP":') ||
      /^(https?:\/\/|codi:\/\/)/i.test(chargeResult.qrPayload.trim());
    if (hasUsableQrOrLink || !audit.qrPayload) {
      audit.qrPayload = chargeResult.qrPayload;
    }

    return this.auditRepository.save(audit);
  }

  async retryFailedAudit(id: string): Promise<Audit> {
    const audit = await this.getAuditById(id);

    if (!audit.paidAt) {
      throw new BadRequestException(
        'No se puede reintentar el análisis porque esta auditoría aún no tiene un pago confirmado.',
      );
    }

    if (audit.status !== AuditStatus.FAILED) {
      throw new BadRequestException(
        `Solo se pueden reintentar auditorías en estado FAILED (estado actual: ${audit.status}).`,
      );
    }

    audit.status = AuditStatus.PROCESSING;
    const updated = await this.auditRepository.save(audit);

    this.logger.log(`Reintentando análisis sin nuevo cobro para auditoría pagada ${audit.id}.`);
    void this.runSecurityAnalysis(audit.id);

    return updated;
  }

  async findByAuditIdOrChargeId(auditId?: string, peyChargeId?: string): Promise<Audit | null> {
    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    if (auditId && uuidRegex.test(auditId.trim())) {
      const byId = await this.auditRepository.findOne({ where: { id: auditId.trim() } });
      if (byId) return byId;
    }

    if (peyChargeId) {
      return this.auditRepository.findOne({ where: { peyChargeId: peyChargeId.trim() } });
    }

    return null;
  }

  /** Alias de compatibilidad hacia atrás */
  async findByChargeIdOrAuditId(peyChargeId?: string, auditId?: string): Promise<Audit | null> {
    return this.findByAuditIdOrChargeId(auditId, peyChargeId);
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
