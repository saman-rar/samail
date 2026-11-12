import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuditEvent as ContractAuditEvent } from '@samail/contracts';
import { z } from 'zod';
import { createZodDto } from 'nestjs-zod';

import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AuditService } from './audit.service';

const AuditQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  action: z.string().max(120).optional(),
  projectId: z.string().min(1).optional(),
});

class AuditQueryDto extends createZodDto(AuditQuerySchema) {}

@ApiTags('audit')
@Controller('audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @Roles('SUPERADMIN')
  @ApiOperation({ summary: 'Recent privileged actions (superadmin only)' })
  async list(
    @CurrentUser() _actor: AuthenticatedUser,
    @Query() query: AuditQueryDto,
  ): Promise<ContractAuditEvent[]> {
    const events = await this.audit.list(query);

    return events.map((event) => ({
      id: event.id,
      actorEmail: event.actorEmail,
      action: event.action,
      targetType: event.targetType,
      targetId: event.targetId,
      projectId: event.projectId,
      ip: event.ip,
      createdAt: event.createdAt.toISOString(),
    }));
  }
}
