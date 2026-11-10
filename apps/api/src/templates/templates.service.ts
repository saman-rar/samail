import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PreviewTemplateResponse, Template as ContractTemplate } from '@mailstack/contracts';
import type { Template } from '@prisma/client';

import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { ProjectsService } from '../projects/projects.service';
import { PrismaService } from '../prisma/prisma.service';
import { buildBuiltInTemplates, DEFAULT_VARIABLES } from './builtin-templates';
import { renderTemplateParts } from './template-renderer';
import type { TemplateVariables } from './template-renderer';
import type { CreateTemplateDto, UpdateTemplateDto } from './templates.dto';

@Injectable()
export class TemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
  ) {}

  /** Idempotently installs the built-ins; existing (possibly edited) rows are kept. */
  async ensureBuiltIns(projectId: string): Promise<void> {
    const builtIns = await buildBuiltInTemplates();

    await this.prisma.template.createMany({
      data: builtIns.map((template) => ({
        projectId,
        name: template.name,
        subject: template.subject,
        html: template.html,
        text: template.text,
        variables: template.variables,
        isBuiltIn: true,
      })),
      skipDuplicates: true,
    });
  }

  async list(actor: AuthenticatedUser, projectId: string): Promise<ContractTemplate[]> {
    await this.projects.assertRole(actor, projectId, ['OWNER', 'ADMIN', 'MEMBER']);
    await this.ensureBuiltIns(projectId);

    const templates = await this.prisma.template.findMany({
      where: { projectId },
      orderBy: [{ isBuiltIn: 'desc' }, { name: 'asc' }],
    });

    return templates.map(toContract);
  }

  async get(actor: AuthenticatedUser, templateId: string): Promise<ContractTemplate> {
    const template = await this.requireTemplate(templateId);
    await this.projects.assertRole(actor, template.projectId, ['OWNER', 'ADMIN', 'MEMBER']);
    return toContract(template);
  }

  async create(actor: AuthenticatedUser, input: CreateTemplateDto): Promise<ContractTemplate> {
    await this.projects.assertRole(actor, input.projectId, ['OWNER', 'ADMIN']);

    const existing = await this.prisma.template.findUnique({
      where: { projectId_name: { projectId: input.projectId, name: input.name } },
    });
    if (existing) {
      throw new ConflictException('A template with that name already exists in this project');
    }

    const template = await this.prisma.template.create({
      data: {
        projectId: input.projectId,
        name: input.name,
        subject: input.subject,
        html: input.html,
        text: input.text ?? null,
        variables: input.variables ?? [],
        isBuiltIn: false,
      },
    });

    return toContract(template);
  }

  async update(
    actor: AuthenticatedUser,
    templateId: string,
    input: UpdateTemplateDto,
  ): Promise<ContractTemplate> {
    const template = await this.requireTemplate(templateId);
    await this.projects.assertRole(actor, template.projectId, ['OWNER', 'ADMIN']);

    const updated = await this.prisma.template.update({
      where: { id: templateId },
      data: {
        ...(input.subject !== undefined ? { subject: input.subject } : {}),
        ...(input.html !== undefined ? { html: input.html } : {}),
        ...(input.text !== undefined ? { text: input.text } : {}),
        ...(input.variables !== undefined ? { variables: input.variables } : {}),
      },
    });

    return toContract(updated);
  }

  async remove(actor: AuthenticatedUser, templateId: string): Promise<{ ok: true }> {
    const template = await this.requireTemplate(templateId);
    await this.projects.assertRole(actor, template.projectId, ['OWNER', 'ADMIN']);

    if (template.isBuiltIn) {
      throw new BadRequestException('Built-in templates cannot be deleted; edit them instead');
    }

    await this.prisma.template.delete({ where: { id: templateId } });
    return { ok: true };
  }

  async preview(
    actor: AuthenticatedUser,
    templateId: string,
    data: TemplateVariables = {},
  ): Promise<PreviewTemplateResponse> {
    const template = await this.requireTemplate(templateId);
    await this.projects.assertRole(actor, template.projectId, ['OWNER', 'ADMIN', 'MEMBER']);

    const rendered = renderTemplateParts({
      subject: template.subject,
      html: template.html,
      text: template.text,
      variables: { ...DEFAULT_VARIABLES, ...data },
    });

    return rendered;
  }

  /** Used by the mail pipeline; seeds built-ins on demand. */
  async resolveForSend(projectId: string, name: string): Promise<Template> {
    await this.ensureBuiltIns(projectId);

    const template = await this.prisma.template.findUnique({
      where: { projectId_name: { projectId, name } },
    });
    if (!template) {
      throw new NotFoundException(`Template "${name}" does not exist in this project`);
    }
    return template;
  }

  private async requireTemplate(templateId: string): Promise<Template> {
    const template = await this.prisma.template.findUnique({ where: { id: templateId } });
    if (!template) {
      throw new NotFoundException('Template not found');
    }
    return template;
  }
}

function toContract(template: Template): ContractTemplate {
  return {
    id: template.id,
    projectId: template.projectId,
    name: template.name,
    subject: template.subject,
    html: template.html,
    text: template.text,
    variables: template.variables,
    isBuiltIn: template.isBuiltIn,
    createdAt: template.createdAt.toISOString(),
    updatedAt: template.updatedAt.toISOString(),
  };
}
