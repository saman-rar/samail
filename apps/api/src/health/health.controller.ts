import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { HealthResponse } from '@mailstack/contracts';

import { Public } from '../common/decorators/public.decorator';
import { HealthService } from './health.service';

@ApiTags('health')
@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  @ApiOperation({
    summary: 'Service and database health',
    description:
      'Returns 200 with `status: "degraded"` when the database is unreachable, so probes can distinguish liveness from readiness.',
  })
  @ApiOkResponse({ description: 'Current health snapshot' })
  check(): Promise<HealthResponse> {
    return this.healthService.check();
  }
}
