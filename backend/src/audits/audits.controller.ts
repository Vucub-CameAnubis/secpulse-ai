import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { AuditsService } from './audits.service';
import { CreateAuditDto, SendPushDto } from './dto/create-audit.dto';
import { Audit } from './entities/audit.entity';

@Controller('audits')
export class AuditsController {
  constructor(private readonly auditsService: AuditsService) {}

  @Post()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async create(@Body() dto: CreateAuditDto): Promise<Audit> {
    return this.auditsService.createAudit(dto);
  }

  @Post(':id/push')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async sendPush(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SendPushDto,
  ): Promise<Audit> {
    return this.auditsService.sendPushNotification(id, dto);
  }

  @Post(':id/retry')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async retry(@Param('id', new ParseUUIDPipe()) id: string): Promise<Audit> {
    return this.auditsService.retryFailedAudit(id);
  }

  @Get(':id')
  async findOne(@Param('id', new ParseUUIDPipe()) id: string): Promise<Audit> {
    return this.auditsService.getAuditById(id);
  }
}
