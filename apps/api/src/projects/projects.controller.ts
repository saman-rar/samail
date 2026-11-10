import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Project, ProjectMember } from '@mailstack/contracts';

import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import {
  AddProjectMemberDto,
  CreateProjectDto,
  UpdateProjectDto,
  UpdateProjectMemberDto,
} from './projects.dto';
import { ProjectsService } from './projects.service';

@ApiTags('projects')
@Controller('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  @ApiOperation({ summary: 'Projects the current user belongs to' })
  list(@CurrentUser() actor: AuthenticatedUser): Promise<Project[]> {
    return this.projects.list(actor);
  }

  @Post()
  @ApiOperation({ summary: 'Create a project (the creator becomes its owner)' })
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: CreateProjectDto,
  ): Promise<Project> {
    return this.projects.create(actor, body);
  }

  @Get(':id')
  get(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string): Promise<Project> {
    return this.projects.get(actor, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: UpdateProjectDto,
  ): Promise<Project> {
    return this.projects.update(actor, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string): Promise<{ ok: true }> {
    return this.projects.remove(actor, id);
  }

  @Get(':id/members')
  listMembers(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<ProjectMember[]> {
    return this.projects.listMembers(actor, id);
  }

  @Post(':id/members')
  addMember(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: AddProjectMemberDto,
  ): Promise<ProjectMember> {
    return this.projects.addMember(actor, id, body);
  }

  @Patch(':id/members/:memberId')
  updateMember(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('memberId') memberId: string,
    @Body() body: UpdateProjectMemberDto,
  ): Promise<ProjectMember> {
    return this.projects.updateMemberRole(actor, id, memberId, body.role);
  }

  @Delete(':id/members/:memberId')
  removeMember(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('memberId') memberId: string,
  ): Promise<{ ok: true }> {
    return this.projects.removeMember(actor, id, memberId);
  }
}
