import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { ApiKey, CreatedApiKey } from '@mailstack/contracts';

import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { CreateApiKeyDto } from './api-keys.dto';
import { ApiKeysService } from './api-keys.service';

@ApiTags('api-keys')
@Controller('api-keys')
export class ApiKeysController {
  constructor(private readonly apiKeys: ApiKeysService) {}

  @Get()
  @ApiOperation({ summary: 'API keys of a project (secrets are never returned)' })
  list(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('projectId') projectId: string,
  ): Promise<ApiKey[]> {
    return this.apiKeys.list(actor, projectId);
  }

  @Post()
  @ApiOperation({ summary: 'Create an API key; the secret is shown once in this response' })
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: CreateApiKeyDto,
  ): Promise<CreatedApiKey> {
    return this.apiKeys.create(actor, body);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Revoke an API key' })
  revoke(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string): Promise<{ ok: true }> {
    return this.apiKeys.revoke(actor, id);
  }
}
