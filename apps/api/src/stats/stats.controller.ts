import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { StatsOverview } from '@samail/contracts';
import { z } from 'zod';
import { createZodDto } from 'nestjs-zod';

import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { StatsService } from './stats.service';

const OverviewQuerySchema = z.object({
  projectId: z.string().min(1),
  hours: z.coerce.number().int().min(1).max(336).optional(),
});

class OverviewQueryDto extends createZodDto(OverviewQuerySchema) {}

@ApiTags('stats')
@Controller('stats')
export class StatsController {
  constructor(private readonly stats: StatsService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Message outcomes and inbound volume over a time window' })
  overview(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: OverviewQueryDto,
  ): Promise<StatsOverview> {
    return this.stats.overview(actor, query.projectId, query.hours ?? 24);
  }
}
