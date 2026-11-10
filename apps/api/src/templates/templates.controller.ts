import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { PreviewTemplateResponse, Template } from '@mailstack/contracts';

import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { CreateTemplateDto, UpdateTemplateDto } from './templates.dto';
import { TemplatesService } from './templates.service';

@ApiTags('templates')
@Controller('templates')
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get()
  @ApiOperation({ summary: 'Templates of a project (built-ins are seeded on first access)' })
  list(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('projectId') projectId: string,
  ): Promise<Template[]> {
    return this.templates.list(actor, projectId);
  }

  @Post()
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: CreateTemplateDto,
  ): Promise<Template> {
    return this.templates.create(actor, body);
  }

  @Get(':id')
  get(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string): Promise<Template> {
    return this.templates.get(actor, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: UpdateTemplateDto,
  ): Promise<Template> {
    return this.templates.update(actor, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string): Promise<{ ok: true }> {
    return this.templates.remove(actor, id);
  }

  @Post(':id/preview')
  @ApiOperation({ summary: 'Render the template with sample data' })
  preview(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: { data?: Record<string, string | number | boolean> },
  ): Promise<PreviewTemplateResponse> {
    return this.templates.preview(actor, id, body.data ?? {});
  }
}
