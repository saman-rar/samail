import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  Project,
  ProjectMember,
  ProjectRole as ContractProjectRole,
} from '@mailstack/contracts';
import type { Prisma } from '@prisma/client';

import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { slugify } from '../common/slug';
import { PrismaService } from '../prisma/prisma.service';
import type { AddProjectMemberDto, CreateProjectDto, UpdateProjectDto } from './projects.dto';

const PROJECT_COUNTS = {
  members: true,
  domains: true,
  mailboxes: true,
} satisfies Prisma.ProjectCountOutputTypeSelect;

const PROJECT_INCLUDE = {
  members: { select: { userId: true, role: true } },
  _count: { select: PROJECT_COUNTS },
} satisfies Prisma.ProjectInclude;

type ProjectWithRelations = Prisma.ProjectGetPayload<{ include: typeof PROJECT_INCLUDE }>;

const MANAGE_ROLES: ContractProjectRole[] = ['OWNER', 'ADMIN'];
const ANY_ROLE: ContractProjectRole[] = ['OWNER', 'ADMIN', 'MEMBER'];

@Injectable()
export class ProjectsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(actor: AuthenticatedUser, input: CreateProjectDto): Promise<Project> {
    const slug = await this.uniqueSlug(slugify(input.slug ?? input.name));

    const project = await this.prisma.project.create({
      data: {
        name: input.name,
        slug,
        members: { create: { userId: actor.id, role: 'OWNER' } },
      },
      include: PROJECT_INCLUDE,
    });

    return this.toProject(project, 'OWNER');
  }

  async list(actor: AuthenticatedUser): Promise<Project[]> {
    const projects = await this.prisma.project.findMany({
      where: { members: { some: { userId: actor.id } } },
      // Newest first: the dashboard pickers default to the first entry, and the
      // project a user just created is the one they are working on.
      orderBy: { createdAt: 'desc' },
      include: PROJECT_INCLUDE,
    });

    return projects.map((project) => {
      const membership = project.members.find((member) => member.userId === actor.id);
      return this.toProject(project, membership?.role ?? 'MEMBER');
    });
  }

  async get(actor: AuthenticatedUser, projectId: string): Promise<Project> {
    const role = await this.assertRole(actor, projectId, ANY_ROLE);
    const project = await this.requireProject(projectId);
    return this.toProject(project, role);
  }

  async update(
    actor: AuthenticatedUser,
    projectId: string,
    input: UpdateProjectDto,
  ): Promise<Project> {
    const role = await this.assertRole(actor, projectId, MANAGE_ROLES);

    const project = await this.prisma.project.update({
      where: { id: projectId },
      data: { name: input.name },
      include: PROJECT_INCLUDE,
    });

    return this.toProject(project, role);
  }

  async remove(actor: AuthenticatedUser, projectId: string): Promise<{ ok: true }> {
    await this.assertRole(actor, projectId, ['OWNER']);
    await this.prisma.project.delete({ where: { id: projectId } });
    return { ok: true };
  }

  async listMembers(actor: AuthenticatedUser, projectId: string): Promise<ProjectMember[]> {
    await this.assertRole(actor, projectId, ANY_ROLE);

    const members = await this.prisma.projectMember.findMany({
      where: { projectId },
      include: { user: { select: { email: true, name: true } } },
      orderBy: { createdAt: 'asc' },
    });

    return members.map((member) => ({
      id: member.id,
      userId: member.userId,
      email: member.user.email,
      name: member.user.name,
      role: member.role,
      createdAt: member.createdAt.toISOString(),
    }));
  }

  async addMember(
    actor: AuthenticatedUser,
    projectId: string,
    input: AddProjectMemberDto,
  ): Promise<ProjectMember> {
    await this.assertRole(actor, projectId, MANAGE_ROLES);

    const user = await this.prisma.user.findUnique({
      where: { email: input.email.toLowerCase() },
      select: { id: true, email: true, name: true },
    });
    if (!user) {
      throw new NotFoundException('No dashboard user with that email');
    }

    const existing = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: user.id } },
    });
    if (existing) {
      throw new ConflictException('That user is already a member of this project');
    }

    const member = await this.prisma.projectMember.create({
      data: { projectId, userId: user.id, role: input.role },
    });

    return {
      id: member.id,
      userId: member.userId,
      email: user.email,
      name: user.name,
      role: member.role,
      createdAt: member.createdAt.toISOString(),
    };
  }

  async updateMemberRole(
    actor: AuthenticatedUser,
    projectId: string,
    memberId: string,
    role: ContractProjectRole,
  ): Promise<ProjectMember> {
    await this.assertRole(actor, projectId, MANAGE_ROLES);
    const member = await this.requireMember(projectId, memberId);

    if (member.role === 'OWNER' && role !== 'OWNER') {
      await this.assertOtherOwnerExists(projectId, memberId);
    }

    const updated = await this.prisma.projectMember.update({
      where: { id: memberId },
      data: { role },
      include: { user: { select: { email: true, name: true } } },
    });

    return {
      id: updated.id,
      userId: updated.userId,
      email: updated.user.email,
      name: updated.user.name,
      role: updated.role,
      createdAt: updated.createdAt.toISOString(),
    };
  }

  async removeMember(
    actor: AuthenticatedUser,
    projectId: string,
    memberId: string,
  ): Promise<{ ok: true }> {
    const actorRole = await this.assertRole(actor, projectId, MANAGE_ROLES);
    const member = await this.requireMember(projectId, memberId);

    if (member.userId === actor.id && actorRole !== 'OWNER') {
      throw new BadRequestException('Only an owner can leave their own project');
    }
    if (member.role === 'OWNER') {
      await this.assertOtherOwnerExists(projectId, memberId);
    }

    await this.prisma.projectMember.delete({ where: { id: memberId } });
    return { ok: true };
  }

  /**
   * Returns the caller's role in the project, or throws.
   * SUPERADMIN acts as an owner everywhere (platform-level administration).
   */
  async assertRole(
    actor: AuthenticatedUser,
    projectId: string,
    allowed: readonly ContractProjectRole[],
  ): Promise<ContractProjectRole> {
    if (actor.role === 'SUPERADMIN') {
      const exists = await this.prisma.project.count({ where: { id: projectId } });
      if (exists === 0) throw new NotFoundException('Project not found');
      return 'OWNER';
    }

    const membership = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: actor.id } },
      select: { role: true },
    });

    if (!membership) {
      // Do not leak project existence across tenants.
      throw new NotFoundException('Project not found');
    }
    if (!allowed.includes(membership.role)) {
      throw new ForbiddenException('Your role in this project does not allow this action');
    }

    return membership.role;
  }

  private async requireProject(projectId: string): Promise<ProjectWithRelations> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: PROJECT_INCLUDE,
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    return project;
  }

  private async requireMember(projectId: string, memberId: string) {
    const member = await this.prisma.projectMember.findFirst({
      where: { id: memberId, projectId },
    });
    if (!member) {
      throw new NotFoundException('Project member not found');
    }
    return member;
  }

  private async assertOtherOwnerExists(projectId: string, excludeMemberId: string): Promise<void> {
    const owners = await this.prisma.projectMember.count({
      where: { projectId, role: 'OWNER', id: { not: excludeMemberId } },
    });
    if (owners === 0) {
      throw new BadRequestException('A project must keep at least one owner');
    }
  }

  private async uniqueSlug(base: string): Promise<string> {
    const existing = await this.prisma.project.findUnique({
      where: { slug: base },
      select: { id: true },
    });
    if (!existing) return base;

    for (let suffix = 2; suffix < 100; suffix += 1) {
      const candidate = `${base.slice(0, 60)}-${suffix}`;
      const taken = await this.prisma.project.findUnique({
        where: { slug: candidate },
        select: { id: true },
      });
      if (!taken) return candidate;
    }

    return `${base.slice(0, 50)}-${Date.now().toString(36)}`;
  }

  private toProject(project: ProjectWithRelations, role: ContractProjectRole): Project {
    return {
      id: project.id,
      name: project.name,
      slug: project.slug,
      createdAt: project.createdAt.toISOString(),
      updatedAt: project.updatedAt.toISOString(),
      role,
      memberCount: project._count.members,
      domainCount: project._count.domains,
      mailboxCount: project._count.mailboxes,
    };
  }
}
