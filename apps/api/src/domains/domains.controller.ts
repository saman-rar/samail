import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Domain, VerifyDomainResponse } from '@mailstack/contracts';

import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { CreateDomainDto } from './domains.dto';
import { DomainsService } from './domains.service';

@ApiTags('domains')
@Controller('domains')
export class DomainsController {
  constructor(private readonly domains: DomainsService) {}

  @Get()
  @ApiOperation({ summary: 'Domains of a project, including their DNS records' })
  list(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('projectId') projectId: string,
  ): Promise<Domain[]> {
    return this.domains.list(actor, projectId);
  }

  @Post()
  @ApiOperation({ summary: 'Register a domain in Stalwart and return its DNS records' })
  create(@CurrentUser() actor: AuthenticatedUser, @Body() body: CreateDomainDto): Promise<Domain> {
    return this.domains.create(actor, body);
  }

  @Get(':id')
  get(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string): Promise<Domain> {
    return this.domains.get(actor, id);
  }

  @Post(':id/verify')
  @ApiOperation({ summary: 'Run live DNS lookups and store per-record statuses' })
  verify(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<VerifyDomainResponse> {
    return this.domains.verify(actor, id);
  }

  @Delete(':id')
  remove(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string): Promise<{ ok: true }> {
    return this.domains.remove(actor, id);
  }
}
